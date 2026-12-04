FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 TZ=Asia/Tashkent
WORKDIR /bot
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd -u 1000 -m bot && mkdir -p /bot/data /bot/logs && chown bot /bot/data /bot/logs
COPY . .
USER bot
CMD ["python", "bot.py"]
