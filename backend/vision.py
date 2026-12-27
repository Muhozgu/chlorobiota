import base64
from typing import Any

import httpx
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status

try:
    from .config import (
        ALLOWED_MIME_TYPES,
        HF_INFERENCE_URL,
        MAX_IMAGE_SIZE_MB,
        VISION_MODEL,
    )
    from .schemas import AnalysisResponse, ErrorResponse
except ImportError:
    from config import (
        ALLOWED_MIME_TYPES,
        HF_INFERENCE_URL,
        MAX_IMAGE_SIZE_MB,
        VISION_MODEL,
    )
    from schemas import AnalysisResponse, ErrorResponse


router = APIRouter()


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


async def call_hugging_face_vision(
    client: httpx.AsyncClient,
    messages: list[dict[str, Any]],
) -> tuple[str, int, int, int]:
    """Send a multimodal request to the configured Hugging Face vision model."""
    try:
        response = await client.post(
            HF_INFERENCE_URL,
            json={
                "model": VISION_MODEL,
                "messages": messages,
                "max_tokens": 1024,
                "temperature": 0.7,
            },
        )
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        status_code = exc.response.status_code
        if status_code == 429:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Hugging Face rate limit exceeded. Please wait and retry.",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Vision provider returned an error: {status_code}",
        ) from exc
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not connect to the vision model server. Check the URL and network.",
        ) from exc

    try:
        data = response.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Hugging Face returned invalid JSON.",
        ) from exc

    try:
        content = data["choices"][0]["message"]["content"]
        if not isinstance(content, str):
            raise TypeError
        usage = data.get("usage", {})
        return (
            content,
            usage.get("prompt_tokens", 0),
            usage.get("completion_tokens", 0),
            usage.get("total_tokens", 0),
        )
    except (KeyError, IndexError, TypeError, AttributeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Hugging Face returned an invalid response.",
        ) from exc


@router.post(
    "/analyze-image",
    response_model=AnalysisResponse,
    summary="Analyze an image using the vision model",
    responses={
        413: {"model": ErrorResponse, "description": "Image too large"},
        415: {"model": ErrorResponse, "description": "Unsupported image type"},
        429: {"model": ErrorResponse, "description": "Hugging Face rate limit exceeded"},
        502: {"model": ErrorResponse, "description": "Hugging Face API error"},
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
    """Analyze an image with the configured Hugging Face vision model."""
    image_b64, media_type = await read_and_encode_image(image)
    messages = [
        {
            "role": "user",
            "content": [
                {
                    "type": "image_url",
                    "image_url": {
                        "url": f"data:{media_type};base64,{image_b64}",
                    },
                },
                {"type": "text", "text": prompt},
            ],
        }
    ]

    analysis, prompt_tokens, completion_tokens, total_tokens = (
        await call_hugging_face_vision(
            request.app.state.hf_client,
            messages,
        )
    )
    return AnalysisResponse(
        analysis=analysis,
        model=VISION_MODEL,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        total_tokens=total_tokens,
    )
