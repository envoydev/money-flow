using System.Globalization;
using System.Net;
using System.Net.Security;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using MoneyFlow.Server.App;
using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.App;

public sealed class ServerProcessTests : IClassFixture<EmptyTestDatabase>, IDisposable
{
    private static CancellationToken Stop => TestContext.Current.CancellationToken;

    private readonly EmptyTestDatabase _test;
    private readonly DirectoryInfo _folder = Directory.CreateTempSubdirectory("mf-tls-");
    private readonly ServerConfig _config;
    private readonly string _thumbprint;

    public ServerProcessTests(EmptyTestDatabase test)
    {
        _test = test;
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var request = new CertificateRequest("CN=localhost", key, HashAlgorithmName.SHA256);
        using var certificate = request.CreateSelfSigned(DateTimeOffset.UtcNow, DateTimeOffset.UtcNow.AddDays(1));
        File.WriteAllText(PathOf("cert.pem"), certificate.ExportCertificatePem());
        File.WriteAllText(PathOf("key.pem"), key.ExportPkcs8PrivateKeyPem());
        _thumbprint = certificate.Thumbprint;
        _config = new ServerConfig
        {
            Port = 0,
            TlsCertFile = PathOf("cert.pem"),
            TlsKeyFile = PathOf("key.pem"),
            StaticDir = null,
            LogLevel = "info",
            Database = test.Config,
            Seed = null,
            Mail = new MailConfig(null, ["SMTP_HOST", "APP_URL"]),
        };
    }

    public void Dispose() => _folder.Delete(recursive: true);

    [Fact]
    public async Task Name_The_Setting_And_The_File_When_The_Certificate_Is_Missing()
    {
        var config = _config with { TlsCertFile = PathOf("nope.pem") };

        var error = await Assert.ThrowsAsync<ConfigError>(() => ServerProcess.StartAsync(config, Stream.Null));

        Assert.Equal($"TLS_CERT_FILE could not be read: {PathOf("nope.pem")}", error.Message);
    }

    [Fact]
    public async Task Migrate_And_Serve_Https_When_It_Starts_And_Free_The_Port_When_It_Stops()
    {
        await _test.ResetAsync();
        await using var log = new LogCapture();
        var server = await ServerProcess.StartAsync(_config, log);
        var port = server.Port;

        using (var client = NewClient())
        {
            var answer = await client.GetStringAsync(new Uri($"https://127.0.0.1:{port}/api/health"), Stop);
            Assert.Equal("""{"status":"ok"}""", answer);
        }

        await server.DisposeAsync();

        using var late = NewClient();
        await Assert.ThrowsAsync<HttpRequestException>(() =>
            late.GetAsync(new Uri($"https://127.0.0.1:{port}/"), Stop)
        );
        Assert.Equal(23, (await _test.AppliedVersionsAsync()).Count);
        Assert.Equal(port, Assert.Single(log.Events("listening")).GetProperty("port").GetInt32());
    }

    [Fact]
    public async Task Tell_The_Health_Check_Whether_The_Server_Is_Well()
    {
        var server = await ServerProcess.StartAsync(_config, Stream.Null);
        var settings = new Settings(
            new Dictionary<string, string?> { ["PORT"] = server.Port.ToString(CultureInfo.InvariantCulture) }
        );
        await using var error = new StringWriter();

        Assert.Equal(0, await HealthCommand.RunAsync(settings, error));
        Assert.Empty(error.ToString());

        await server.DisposeAsync();

        Assert.Equal(1, await HealthCommand.RunAsync(settings, error));
        Assert.StartsWith("healthcheck: ", error.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Start_And_Log_The_Names_When_Mail_Settings_Are_Missing()
    {
        await using var log = new LogCapture();

        var server = await ServerProcess.StartAsync(_config with { LogLevel = "warn" }, log);
        await server.DisposeAsync();

        var line = Assert.Single(log.Events("email is not set up"));
        Assert.Equal("""["SMTP_HOST","APP_URL"]""", line.GetProperty("missing").GetRawText());
        Assert.Empty(log.Events("listening"));
    }

    [Fact]
    public async Task Seed_The_First_User_Before_It_Serves()
    {
        await _test.ResetAsync();
        var folder = await new ExtractionFixture().WriteAsync();
        await using var log = new LogCapture();
        try
        {
            var seed = new SeedConfig("zz-owner", TestUsers.Password, folder);
            var server = await ServerProcess.StartAsync(_config with { Seed = seed }, log);
            await server.DisposeAsync();
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }

        Assert.Equal(
            ["zz-owner"],
            await _test.Database.QueryAsync("SELECT username FROM users", row => row.Text("username"))
        );
        Assert.Single(log.Events("seed loaded"));
        Assert.Single(log.Events("listening"));
    }

    private string PathOf(string name) => Path.Combine(_folder.FullName, name);

    private HttpClient NewClient() =>
        new(
            new SocketsHttpHandler
            {
                SslOptions = new SslClientAuthenticationOptions
                {
                    RemoteCertificateValidationCallback = (_, certificate, _, _) =>
                        certificate is X509Certificate2 sent && sent.Thumbprint == _thumbprint,
                },
            }
        )
        {
            DefaultRequestVersion = HttpVersion.Version11,
        };
}
