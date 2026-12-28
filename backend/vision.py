import asyncio
import base64

import httpx
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status
from groq import APIConnectionError, APIStatusError, AsyncGroq, RateLimitError

try:
    from .config import (
        ALLOWED_MIME_TYPES,
        GEMINI_API_URL,
        GROQ_VISION_MODEL,
        MAX_IMAGE_SIZE_MB,
        VISION_MODEL,
    )
    from .schemas import AnalysisResponse, ErrorResponse
except ImportError:
    from config import (
        ALLOWED_MIME_TYPES,
        GEMINI_API_URL,
        GROQ_VISION_MODEL,
        MAX_IMAGE_SIZE_MB,
        VISION_MODEL,
    )
    from schemas import AnalysisResponse, ErrorResponse


router = APIRouter()

VISION_RETRY_ATTEMPTS = 3
VISION_RETRY_DELAY_SECONDS = 1.0


async def call_groq_vision(
    client: AsyncGroq,
    image_b64: str,
    media_type: str,
    prompt: str,
) -> str:
    """Analyze an image with Qwen through Groq."""
    try:
        completion = await client.chat.completions.create(
            model=GROQ_VISION_MODEL,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {
                            "type": "image_url",
                            "image_url": {
                                "url": f"data:{media_type};base64,{image_b64}",
                            },
                        },
                    ],
                }
            ],
            max_tokens=1024,
            temperature=0.7,
        )
    except RateLimitError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Groq vision rate limit exceeded. Please wait and retry.",
        ) from exc
    except APIStatusError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Groq vision API error: {exc.message}",
        ) from exc
    except APIConnectionError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not connect to the Groq vision API. Check your network.",
        ) from exc

    answer = completion.choices[0].message.content
    if not isinstance(answer, str) or not answer:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Groq vision returned an invalid response.",
        )
    return answer


async def read_and_encode_image(file: UploadFile) -> tuple[str, str]:
    """Validate, read, and Base64-encode an uploaded image."""
    if file.content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported image type '{file.content_type}'. "
                   f"Allowed: {', '.join(ALLOWED_MIME_TYPES)}",
        )

    image_bytes = await file.read()
    size_mb = len(image_bytes) / (1024 * 1024)
    if size_mb > MAX_IMAGE_SIZE_MB:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Image too large ({size_mb:.1f} MB). Maximum is {MAX_IMAGE_SIZE_MB} MB.",
        )

    return base64.standard_b64encode(image_bytes).decode("utf-8"), file.content_type


async def call_google_ai_studio_vision(
    client: httpx.AsyncClient,
    image_b64: str,
    media_type: str,
    prompt: str,
) -> tuple[str, int, int, int]:
    """Send an image and prompt to Gemma through Google AI Studio."""
    url = f"{GEMINI_API_URL.rstrip('/')}/models/{VISION_MODEL}:generateContent"
    for attempt in range(VISION_RETRY_ATTEMPTS):
        try:
            response = await client.post(
                url,
                json={
                    "contents": [
                        {
                            "parts": [
                                {
                                    "inline_data": {
                                        "mime_type": media_type,
                                        "data": image_b64,
                                    },
                                },
                                {"text": prompt},
                            ],
                        }
                    ],
                    "generationConfig": {
                        "maxOutputTokens": 1024,
                        "temperature": 0.7,
                    },
                },
            )
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            status_code = exc.response.status_code
            if status_code == 429:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Google AI Studio rate limit exceeded. Please wait and retry.",
                ) from exc
            if status_code == 503 and attempt < VISION_RETRY_ATTEMPTS - 1:
                await asyncio.sleep(VISION_RETRY_DELAY_SECONDS * (2**attempt))
                continue
            if status_code == 503:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Google AI Studio is temporarily overloaded. Please try again in a moment.",
                ) from exc
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Google AI Studio returned an error: {status_code}",
            ) from exc
        except httpx.RequestError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Could not connect to the vision model server. Check the URL and network.",
            ) from exc
        break

    try:
        data = response.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Google AI Studio returned invalid JSON.",
        ) from exc

    try:
        parts = data["candidates"][0]["content"]["parts"]
        content = "".join(
            part["text"] for part in parts if isinstance(part.get("text"), str)
        )
        if not content:
            raise TypeError
        usage = data.get("usageMetadata", {})
        return (
            content,
            usage.get("promptTokenCount", 0),
            usage.get("candidatesTokenCount", 0),
            usage.get("totalTokenCount", 0),
        )
    except (KeyError, IndexError, TypeError, AttributeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Google AI Studio returned an invalid response.",
        ) from exc


@router.post(
    "/analyze-image",
    response_model=AnalysisResponse,
    summary="Analyze an image using the vision model",
    responses={
        413: {"model": ErrorResponse, "description": "Image too large"},
        415: {"model": ErrorResponse, "description": "Unsupported image type"},
        429: {"model": ErrorResponse, "description": "Google AI Studio rate limit exceeded"},
        502: {"model": ErrorResponse, "description": "Google AI Studio API error"},
    },
)
async def analyze_image(
    request: Request,
    image: UploadFile = File(..., description="The image to analyze (JPEG, PNG, GIF, WebP)"),
    prompt: str = Form(
        default="Describe this image in detail.",
        description="The question or instruction for the model.",
    ),
):
    """Analyze an image with the configured Google AI Studio vision model."""
    image_b64, media_type = await read_and_encode_image(image)

    try:
        analysis, prompt_tokens, completion_tokens, total_tokens = (
            await call_google_ai_studio_vision(
                request.app.state.google_client,
                image_b64,
                media_type,
                prompt,
            )
        )
    except HTTPException as exc:
        if exc.status_code != status.HTTP_503_SERVICE_UNAVAILABLE:
            raise
        analysis = await call_groq_vision(
            request.app.state.groq_client,
            image_b64,
            media_type,
            prompt,
        )
        prompt_tokens = completion_tokens = total_tokens = 0
    return AnalysisResponse(
        analysis=analysis,
        model=VISION_MODEL,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        total_tokens=total_tokens,
    )
