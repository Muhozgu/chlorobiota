from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from groq import AsyncGroq

try:
    from .chat import router as chat_router
    from .config import (
        GEMINI_API_KEY,
        GROQ_API_KEY,
        GROQ_VISION_MODEL,
        TEXT_MODEL,
        VISION_MODEL,
    )
    from .vision import router as vision_router
except ImportError:
    from chat import router as chat_router
    from config import (
        GEMINI_API_KEY,
        GROQ_API_KEY,
        GROQ_VISION_MODEL,
        TEXT_MODEL,
        VISION_MODEL,
    )
    from vision import router as vision_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Create shared model clients for the application lifetime."""
    app.state.groq_client = AsyncGroq(api_key=GROQ_API_KEY)
    app.state.google_client = httpx.AsyncClient(
        headers={
            "x-goog-api-key": GEMINI_API_KEY,
            "Content-Type": "application/json",
        },
        timeout=60.0,
    )
    yield
    await app.state.groq_client.close()
    await app.state.google_client.aclose()


app = FastAPI(
    title="Chlorobiota AI API",
    description="Plant recognition with a vision model and conversational answers with a text LLM.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        # "https://chlorobiota.vercel.app",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(vision_router)
app.include_router(chat_router)


@app.get("/health", summary="Health check")
async def health():
    return {
        "status": "ok",
        "model": VISION_MODEL,
        "vision_model": VISION_MODEL,
        "vision_provider": "google-ai-studio",
        "vision_fallback_model": GROQ_VISION_MODEL,
        "vision_fallback_provider": "groq",
        "text_model": TEXT_MODEL,
        "text_provider": "groq",
    }
