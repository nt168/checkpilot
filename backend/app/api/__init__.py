from .vnc import router as vnc_router
from .ai import router as ai_router
from .chat import router as chat_router
from .vnc_websocket import router as vnc_websocket_router

__all__ = ["vnc_router", "ai_router", "chat_router", "vnc_websocket_router"]
