using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Commands;

/// <summary>Asks the server in the same container whether it is well, for the health check of the image.</summary>
internal static class HealthCommand
{
    public const string Name = "health";

    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(3);

    /// <summary>Sends one request.</summary>
    /// <param name="settings">The settings, for the port.</param>
    /// <param name="error">Where a failure is written.</param>
    /// <returns>0 when the server is well, or 1.</returns>
    public static async Task<int> RunAsync(Settings settings, TextWriter error)
    {
        try
        {
            var url = new Uri($"https://127.0.0.1:{settings.Port("PORT", ServerConfig.DefaultPort)}/api/health");
            // The certificate is not checked: the call never leaves the container.
            using var handler = new HttpClientHandler
            {
                ServerCertificateCustomValidationCallback =
                    HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,
            };
            using var client = new HttpClient(handler) { Timeout = Patience };
            using var answer = await client.GetAsync(url);
            if (answer.IsSuccessStatusCode)
            {
                return 0;
            }

            await error.WriteLineAsync($"healthcheck: status {(int)answer.StatusCode}");
        }
        catch (Exception failure) when (failure is HttpRequestException or TaskCanceledException or ConfigError)
        {
            await error.WriteLineAsync($"healthcheck: {failure.Message}");
        }

        return 1;
    }
}
