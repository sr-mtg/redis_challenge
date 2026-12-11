
# Build stage
FROM mcr.microsoft.com/dotnet/sdk:10.0.100 AS build

WORKDIR /src

# Restore dependencies
COPY src/Shop.Catalog/Shop.Catalog.csproj src/Shop.Catalog/
RUN dotnet restore src/Shop.Catalog/Shop.Catalog.csproj

# Copy source and publish
COPY . .
RUN dotnet publish src/Shop.Catalog/Shop.Catalog.csproj \
    --configuration Release \
    --no-restore \
    --output /app/publish \
    /p:UseAppHost=false

# Runtime stage
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final

WORKDIR /app

COPY --from=build /app/publish .

ENV ASPNETCORE_HTTP_PORTS=8080

EXPOSE 8080

# Run as non-root
USER $APP_UID

ENTRYPOINT ["dotnet", "Shop.Catalog.dll"]

