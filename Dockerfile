FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATABASE_PATH=/tmp/cardy/ledger.sqlite3 \
    CODEF_MODE=mock \
    SYNC_ENABLED=false

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY ledger ./ledger
COPY docs/knowledge/korean-cards-benefits.md ./docs/knowledge/
RUN mkdir -p /app/ledger/static /tmp/cardy \
    && useradd --uid 10001 --create-home --shell /usr/sbin/nologin cardy \
    && chown -R cardy:cardy /app /tmp/cardy \
    && chmod 1777 /tmp/cardy

USER 10001

EXPOSE 8000

CMD ["python", "-m", "uvicorn", "ledger.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
