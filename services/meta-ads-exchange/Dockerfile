FROM eclipse-temurin:25.0.5_8-jdk-noble@sha256:80f67fb3d6f76e2d817d98a4cc2a9cf05f054d4e6adc5e2144bde671d722e63f AS build
# CVE-2026-114938: retain until the runtime is vendor-confirmed patched.
ENV JDK_JAVA_OPTIONS="-XX:-UseBASE64Intrinsics"

WORKDIR /workspace

COPY gradlew gradlew
COPY gradle gradle
COPY settings.gradle build.gradle ./
RUN chmod +x gradlew && ./gradlew --no-daemon dependencies

COPY src src
RUN ./gradlew --no-daemon bootJar

FROM eclipse-temurin:25.0.5_8-jre-noble@sha256:e3b6f7887a50f20d8f07abf279d8a81a5953fb398a9555bd9edd56b9bd15968c
# CVE-2026-114938: retain until the runtime is vendor-confirmed patched.
ENV JDK_JAVA_OPTIONS="-XX:-UseBASE64Intrinsics"

RUN useradd --system --create-home --home-dir /app --shell /usr/sbin/nologin appuser

WORKDIR /app

COPY --from=build /workspace/build/libs/*.jar /app/app.jar

RUN mkdir -p /var/lib/meta-ads-exchange/tmp/assets \
    && chown -R appuser:appuser /app /var/lib/meta-ads-exchange

USER appuser

EXPOSE 8080

ENV JAVA_OPTS="" \
    SPRING_PROFILES_ACTIVE=prod

ENTRYPOINT ["sh", "-c", "java $JAVA_OPTS -jar /app/app.jar"]
