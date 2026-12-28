import uuid
from dataclasses import dataclass, field
from typing import Any

from fastapi import APIRouter, File, HTTPException, Request, UploadFile, status
from groq import APIConnectionError, APIStatusError, RateLimitError

try:
    from .config import TEXT_MODEL
    from .schemas import ChatRequest, ChatResponse, StartSessionResponse
    from .vision import (
        call_google_ai_studio_vision,
        call_groq_vision,
        read_and_encode_image,
    )
except ImportError:
    from config import TEXT_MODEL
    from schemas import ChatRequest, ChatResponse, StartSessionResponse
    from vision import (
        call_google_ai_studio_vision,
        call_groq_vision,
        read_and_encode_image,
    )


router = APIRouter()


@dataclass
class ChatSession:
    image_b64: str
    media_type: str
    history: list[dict[str, Any]] = field(default_factory=list)
    vision_result: str | None = None
    turn: int = 0


sessions: dict[str, ChatSession] = {}


@router.post("/chat/start", response_model=StartSessionResponse)
async def chat_start(image: UploadFile = File(...)):
    image_b64, media_type = await read_and_encode_image(image)
    session_id = str(uuid.uuid4())
    sessions[session_id] = ChatSession(
        image_b64=image_b64,
        media_type=media_type,
    )
    return StartSessionResponse(
        session_id=session_id,
        message="Session started. Send questions to /chat/message.",
    )


@router.post("/chat/message", response_model=ChatResponse)
async def chat_message(body: ChatRequest, request: Request):
    session = sessions.get(body.session_id)
    if not session:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Session '{body.session_id}' not found. Start one at /chat/start.",
        )

    if session.vision_result is None:
        try:
            answer, _, _, _ = await call_google_ai_studio_vision(
                request.app.state.google_client,
                session.image_b64,
                session.media_type,
                body.question,
            )
        except HTTPException as exc:
            if exc.status_code != status.HTTP_503_SERVICE_UNAVAILABLE:
                raise
            answer = await call_groq_vision(
                request.app.state.groq_client,
                session.image_b64,
                session.media_type,
                body.question,
            )
        session.vision_result = answer
        session.turn = 1
        return ChatResponse(
            session_id=body.session_id,
            answer=answer,
            turn=session.turn,
        )

    if not session.history:
        session.history.append(
            {
                "role": "system",
                "content": (
                    "You are a knowledgeable plant assistant. Use the following "
                    "vision-model analysis as factual context for your answers. "
                    "Do not claim you can see the image yourself.\n\n"
                    f"Vision analysis:\n{session.vision_result}"
                ),
            }
        )

    session.history.append({"role": "user", "content": body.question})
    try:
        completion = await request.app.state.groq_client.chat.completions.create(
            model=TEXT_MODEL,
            messages=session.history,
            max_tokens=1024,
            temperature=0.7,
        )
    except RateLimitError as exc:
        session.history.pop()
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit hit. Please wait and retry.",
        ) from exc
    except APIStatusError as exc:
        session.history.pop()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Groq API error: {exc.message}",
        ) from exc
    except APIConnectionError as exc:
        session.history.pop()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not connect to the Groq API. Check your network.",
        ) from exc

    answer = completion.choices[0].message.content
    session.history.append({"role": "assistant", "content": answer})
    session.turn += 1
    return ChatResponse(
        session_id=body.session_id,
        answer=answer,
        turn=session.turn,
    )


@router.delete("/chat/clear/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def chat_clear(session_id: str):
    if session_id not in sessions:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Session '{session_id}' not found.",
        )
    del sessions[session_id]
