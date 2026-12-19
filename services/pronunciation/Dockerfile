# Maraki pronunciation service: docker build -t maraki-pronunciation services/pronunciation
# BASE lets you pull the same official image from a mirror, e.g. public.ecr.aws/docker/library/python:3.12-slim
ARG BASE=python:3.12-slim
FROM ${BASE}

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PRONUNCIADA_CACHE=/models \
    PRON_HOST=0.0.0.0 \
    PRON_PORT=8790

# ffmpeg converts phone/browser recordings (M4A/AAC, WebM, 3GP, AMR); OGG/WAV/MP3 need no conversion.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

# Bake the ~52 MB model into the image so containers start without a download.
RUN useradd --system --uid 10001 maraki && mkdir -p /models && chown maraki /models
USER maraki
RUN python -c "from pronunciada import Scorer; Scorer('en')"

COPY server.py practice.py sentences.json ./
EXPOSE 8790
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8790/v1/health', timeout=3)"
# PRON_API_KEYS must be set (the server refuses to listen on 0.0.0.0 without it).
CMD ["python", "server.py"]
