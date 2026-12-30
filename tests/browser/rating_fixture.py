"""Run from the root with python -m uvicorn --app-dir tests/browser rating_fixture:app --port 8001."""
from datetime import UTC, datetime

from backend.app.main import create_app
from backend.app.settings import Settings


# Match the browser and the weekend inventory snapshot in test_weekend.py.
app = create_app(settings=Settings(), now=lambda: datetime(2026, 12, 29, 12, tzinfo=UTC))
