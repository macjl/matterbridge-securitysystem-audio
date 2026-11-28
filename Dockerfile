ARG MATTERBRIDGE_BASE_IMAGE=luligu/matterbridge:3.11.5
# Build against the stock image to use its libc ABI.
ARG NATIVE_BASE_IMAGE=luligu/matterbridge:3.11.5
FROM ${NATIVE_BASE_IMAGE} AS build
RUN sed -i 's/^Types: deb$/Types: deb deb-src/' /etc/apt/sources.list.d/debian.sources \
    && apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev libasound2-dev
WORKDIR /build
COPY native/alsa.c native/
COPY scripts/build-native.sh scripts/
RUN sh scripts/build-native.sh /build/output

FROM scratch AS native-files
COPY --from=build /build/output/ /

FROM ${MATTERBRIDGE_BASE_IMAGE}
COPY package.json index.js player.js pcm.js profiles.js mixer.js /usr/local/lib/node_modules/matterbridge-macjl-securitysystem-audio/
COPY --from=build /build/output/native/ /usr/local/lib/node_modules/matterbridge-macjl-securitysystem-audio/native/
COPY apps/frontend/build/ /usr/local/lib/node_modules/matterbridge-macjl-securitysystem-audio/apps/frontend/build/
COPY docker-start.sh /usr/local/bin/matterbridge-macjl-securitysystem-audio-start
CMD ["/bin/sh", "/usr/local/bin/matterbridge-macjl-securitysystem-audio-start"]
