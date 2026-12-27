from pydantic import BaseModel


class AnalysisResponse(BaseModel):
    analysis: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int


class ErrorResponse(BaseModel):
    error: str
    detail: str


class StartSessionResponse(BaseModel):
    session_id: str
    message: str


class ChatRequest(BaseModel):
    session_id: str
    question: str


class ChatResponse(BaseModel):
    session_id: str
    answer: str
    turn: int
