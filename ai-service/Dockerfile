FROM python:3.13-slim

WORKDIR /app

# Install FastAPI dependencies
COPY ai-service/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY ai-service/app/ /app/app/

ENV AI_SERVICE_HOST=0.0.0.0
ENV AI_SERVICE_PORT=8090
ENV AI_PROVIDER=mock

EXPOSE 8090
CMD ["python", "-m", "app.service"]

