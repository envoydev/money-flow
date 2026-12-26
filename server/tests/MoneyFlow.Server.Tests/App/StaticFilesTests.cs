using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.App;

/// <summary>The pages of the web app, sent from a folder with one page and one script.</summary>
public sealed class StaticFilesTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private const string Page = "<!doctype html><title>Money Flow</title>";
    private const string Script = "console.log(1);";

    private static readonly (string, string) Html = ("Accept", "text/html,*/*;q=0.8");

    private readonly DirectoryInfo _parent = Directory.CreateTempSubdirectory("mf-static-");
    private TestApp _app = null!;

    public async ValueTask InitializeAsync()
    {
        var folder = Path.Combine(_parent.FullName, "browser");
        Directory.CreateDirectory(Path.Combine(folder, "media"));
        await File.WriteAllTextAsync(Path.Combine(_parent.FullName, "outside.txt"), "ZZ-outside");
        await File.WriteAllTextAsync(Path.Combine(folder, "index.html"), Page);
        await File.WriteAllTextAsync(Path.Combine(folder, "main-abc.js"), Script);
        await File.WriteAllTextAsync(Path.Combine(folder, ".hidden"), "ZZ-hidden");
        Directory.CreateDirectory(Path.Combine(folder, ".git"));
        await File.WriteAllTextAsync(Path.Combine(folder, ".git", "config.txt"), "ZZ-hidden");
        await File.WriteAllTextAsync(Path.Combine(folder, "media", "font.woff2"), "ZZ-font");
        _app = await TestApp.StartAsync(test, setup => setup with { StaticDir = folder });
    }

    public async ValueTask DisposeAsync()
    {
        await _app.DisposeAsync();
        _parent.Delete(recursive: true);
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/transactions")]
    [InlineData("/transactions/7?back=1")]
    [InlineData("/apiary")]
    [InlineData("/index.html")]
    public async Task Send_The_Page_When_The_Path_Is_A_Page_Of_The_App(string path)
    {
        var answer = await _app.SendAsync("GET", path, null, Html);

        Assert.Equal((HttpStatusCode.OK, Page), (answer.Status, answer.Text));
        Assert.Equal("no-cache", answer.Header("Cache-Control"));
        Assert.Equal("text/html; charset=utf-8", answer.Header("Content-Type"));
        Assert.Equal("nosniff", answer.Header("X-Content-Type-Options"));
    }

    [Theory]
    [InlineData("/main-abc.js", Script, "application/javascript; charset=utf-8")]
    [InlineData("/media/font.woff2", "ZZ-font", "font/woff2")]
    public async Task Let_A_Browser_Keep_A_File_For_A_Year_When_Its_Name_Has_A_Hash(
        string path,
        string text,
        string type
    )
    {
        var answer = await _app.SendAsync("GET", path);

        Assert.Equal((HttpStatusCode.OK, text), (answer.Status, answer.Text));
        Assert.Equal("public, max-age=31536000, immutable", answer.Header("Cache-Control"));
        Assert.Equal(type, answer.Header("Content-Type"));
    }

    [Fact]
    public async Task Send_No_Text_When_The_Browser_Has_The_File_Or_Asks_For_Its_Head()
    {
        var tag = (await _app.SendAsync("GET", "/main-abc.js")).Header("ETag")!;

        var known = await _app.SendAsync("GET", "/main-abc.js", null, ("If-None-Match", tag));
        var head = await _app.SendAsync("HEAD", "/main-abc.js");

        Assert.Equal((HttpStatusCode.NotModified, ""), (known.Status, known.Text));
        Assert.Equal((HttpStatusCode.OK, ""), (head.Status, head.Text));
    }

    [Theory]
    [InlineData("/api")]
    [InlineData("/api/")]
    [InlineData("/api/nope")]
    [InlineData("/api/index.html")]
    public async Task Answer_The_Envelope_When_The_Path_Is_One_Of_The_Api(string path) =>
        AssertNotFound(await _app.SendAsync("GET", path, null, Html));

    [Theory]
    [InlineData("GET", "/missing.js")]
    [InlineData("GET", "/media")]
    [InlineData("GET", "/media/")]
    [InlineData("GET", "/main-abc.js/")]
    [InlineData("GET", "/.hidden")]
    [InlineData("GET", "/%2ehidden")]
    [InlineData("GET", "/.git/config.txt")]
    [InlineData("GET", "/MAIN-ABC.JS/x")]
    [InlineData("HEAD", "/transactions")]
    [InlineData("POST", "/main-abc.js")]
    [InlineData("GET", "/../outside.txt")]
    [InlineData("GET", "/%2e%2e/outside.txt")]
    [InlineData("GET", "/%2e%2e/%2e%2e/etc/passwd")]
    [InlineData("GET", "/media/..%2f..%2foutside.txt")]
    [InlineData("GET", "/media/..%5c..%5coutside.txt")]
    public async Task Answer_Not_Found_When_No_File_May_Be_Sent(string method, string path)
    {
        var answer = await _app.SendAsync(method, path);

        if (method == "HEAD")
        {
            Assert.Equal(HttpStatusCode.NotFound, answer.Status);

            return;
        }

        AssertNotFound(answer);
    }

    [Fact]
    public async Task Send_No_Page_When_The_Server_Has_No_Folder()
    {
        await using var app = await TestApp.StartAsync(test);

        AssertNotFound(await app.SendAsync("GET", "/", null, Html));
    }

    private static void AssertNotFound(TestAnswer answer)
    {
        Assert.Equal(HttpStatusCode.NotFound, answer.Status);
        Assert.Equal("""{"error":{"code":"not_found","message":"Not found."}}""", answer.Text);
    }
}
