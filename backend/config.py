import os
from pathlib import Path

from dotenv import load_dotenv


load_dotenv(Path(__file__).resolve().parent.parent / ".env")

GROQ_API_KEY = os.getenv("GROQ_API_KEY")
if not GROQ_API_KEY:
    raise RuntimeError("GROQ_API_KEY is not set. Check your .env file.")

HF_API_TOKEN = os.getenv("HF_API_TOKEN")
if not HF_API_TOKEN:
    raise RuntimeError("HF_API_TOKEN is not set. Check your .env file.")

VISION_MODEL = (
    os.getenv("VISION_MODEL", "").strip()
    or "meta-llama/Llama-3.2-11B-Vision-Instruct"
)
TEXT_MODEL = os.getenv("TEXT_MODEL", "llama-3.3-70b-versatile")

MAX_IMAGE_SIZE_MB = 10
ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "image/gif", "image/webp"}
HF_INFERENCE_URL = os.getenv(
    "HF_INFERENCE_URL",
    "https://router.huggingface.co/v1/chat/completions",
)
