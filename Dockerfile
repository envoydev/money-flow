# syntax=docker/dockerfile:1

FROM node:26.14-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS web
WORKDIR /build
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY angular.json tsconfig.json tsconfig.app.json ./
COPY public/ public/
COPY src/ src/
RUN NG_CLI_ANALYTICS=false npx --no-install ng build

FROM mcr.microsoft.com/dotnet/sdk:11.0.101-resolute@sha256:d50f6bd1a60bcc7a16eb0ea542e5663a7ddba5308a35f106c53e5c4465873831 AS server
WORKDIR /build/server-dotnet
COPY server-dotnet/global.json server-dotnet/Directory.Build.props server-dotnet/Directory.Packages.props server-dotnet/.editorconfig ./
COPY server-dotnet/src/MoneyFlow.Server/MoneyFlow.Server.csproj server-dotnet/src/MoneyFlow.Server/packages.lock.json src/MoneyFlow.Server/
RUN --mount=type=cache,target=/root/.nuget/packages dotnet restore src/MoneyFlow.Server --locked-mode
COPY server/migrations/ /build/server/migrations/
COPY server-dotnet/src/ src/
RUN --mount=type=cache,target=/root/.nuget/packages dotnet publish src/MoneyFlow.Server --no-restore -c Release -o /app/server

FROM mcr.microsoft.com/dotnet/aspnet:11.0.1-resolute@sha256:7307feb1b08419ff3d001b9f0280fbc090f5ec31f8de3caddac5b460e9e284a9
ENV STATIC_DIR=/app/browser \
    PATH=/app/server:$PATH
WORKDIR /app/server
COPY --from=server /app/server ./
COPY --from=web /build/dist/money-flow/browser /app/browser
# The user id of the earlier Node image, so a key file on a Linux host stays readable.
USER 1000:1000
EXPOSE 8443
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["money-flow", "health"]
CMD ["money-flow", "start"]
