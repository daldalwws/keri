# Attendee (https://github.com/attendee-labs/attendee) for ARM64 (Oracle Always Free A1).
# Upstream Dockerfile is amd64-only: Google Chrome .deb + x86-only zoom-meeting-sdk wheel.
# Differences from upstream:
#   - Chromium + chromedriver (arm64) from ppa:xtradeb/apps instead of pinned Google Chrome 134
#   - zoom-meeting-sdk is not installed -> native Zoom bot unavailable; Keri uses zoom_settings.sdk="web"
# Build context: the upstream source checked out by update.sh (deploy/attendee-src).
FROM ubuntu:22.04 AS base

SHELL ["/bin/bash", "-c"]
ENV project=attendee
ENV cwd=/$project
WORKDIR $cwd
ARG DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y \
    build-essential ca-certificates cmake curl gdb git gfortran libopencv-dev \
    libdbus-1-3 libgbm1 libgl1-mesa-glx libglib2.0-0 libglib2.0-dev libssl-dev \
    libx11-dev libx11-xcb1 libxcb-image0 libxcb-keysyms1 libxcb-randr0 libxcb-shape0 \
    libxcb-shm0 libxcb-xfixes0 libxcb-xtest0 libgl1-mesa-dri libxfixes3 linux-libc-dev \
    pkgconf python3-pip tar unzip zip vim libpq-dev software-properties-common

RUN apt-get install -y xvfb xauth x11-xkb-utils xfonts-100dpi xfonts-75dpi xfonts-scalable \
    xfonts-cyrillic x11-apps libvulkan1 fonts-liberation xdg-utils wget

# Chromium + matching chromedriver for arm64 (Ubuntu's own chromium is snap-only, unusable in Docker)
RUN add-apt-repository -y ppa:xtradeb/apps \
    && apt-get update && apt-get install -y chromium chromium-driver \
    && ln -sf /usr/bin/chromedriver /usr/local/bin/chromedriver \
    && ln -sf /usr/bin/chromium /usr/bin/google-chrome \
    && ln -sf /usr/bin/chromium /usr/bin/google-chrome-stable

RUN apt-get install -y libasound2 libasound2-plugins alsa alsa-utils alsa-oss \
    pulseaudio pulseaudio-utils ffmpeg universal-ctags xterm xclip \
    && apt-get install -y libavdevice-dev && pip uninstall -y av && pip install --no-binary av "av==12.0.0"

RUN apt-get install -y gstreamer1.0-alsa gstreamer1.0-tools gstreamer1.0-plugins-base \
    gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-plugins-ugly gstreamer1.0-libav \
    libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev libgirepository1.0-dev --fix-missing \
    && rm -rf /var/lib/apt/lists/*

RUN ln -s /usr/bin/python3 /usr/bin/python

FROM base AS deps
COPY requirements.txt .
# zoom-meeting-sdk ships only x86_64 wheels; it is imported lazily by the native Zoom adapter only
RUN grep -v '^zoom-meeting-sdk' requirements.txt > /tmp/requirements.txt \
    && pip install -r /tmp/requirements.txt

ENV TINI_VERSION=v0.19.0
ADD https://github.com/krallin/tini/releases/download/${TINI_VERSION}/tini-arm64 /tini
RUN echo "07952557df20bfd2a95f9bef198b445e006171969499a1d361bd9e6f8e5e0e81  /tini" | sha256sum -c - \
    && chmod +x /tini

FROM deps AS build
RUN useradd -m -u 1000 -s /bin/bash app
WORKDIR $cwd
COPY --chown=app:app --chmod=0755 entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --chown=app:app . .
RUN mkdir -p "$cwd/staticfiles" && chown -R app:app "$cwd/staticfiles"

# The app writes Chrome policies to /tmp; point both Chrome and Chromium policy dirs at it
RUN mkdir -p /etc/opt/chrome/policies/managed /etc/chromium/policies/managed \
  && ln -s /tmp/attendee-chrome-policies.json /etc/opt/chrome/policies/managed/attendee-chrome-policies.json \
  && ln -s /tmp/attendee-chrome-policies.json /etc/chromium/policies/managed/attendee-chrome-policies.json

USER app
ENTRYPOINT ["/tini","--","/usr/local/bin/entrypoint.sh"]
CMD ["bash"]
