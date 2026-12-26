using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;

namespace MoneyFlow.Server.App;

/// <summary>Sends the built web app, and its one page for every path that the app itself routes.</summary>
internal static class StaticFiles
{
    private const string Page = "/index.html";
    private const string ApiPath = "/api";
    private const string HtmlType = "text/html";

    /// <summary>The build puts a hash into each file name, so a file never changes under its name.</summary>
    private const string KeepForAYear = "public, max-age=31536000, immutable";

    /// <summary>Adds the files to the pipeline, after the routes.</summary>
    /// <param name="app">The app.</param>
    /// <param name="folder">The folder of the built web app.</param>
    public static void Use(IApplicationBuilder app, string folder)
    {
        var options = new StaticFileOptions
        {
            FileProvider = new PhysicalFileProvider(Path.GetFullPath(folder)),
            ContentTypeProvider = ContentTypes(),
            OnPrepareResponse = SetHeaders,
        };
        app.UseWhen(context => !IsHidden(context.Request.Path), files => files.UseStaticFiles(options));
        app.Use(ChoosePageAsync);
        app.UseWhen(context => context.Request.Path == Page, page => page.UseStaticFiles(options));
    }

    private static Task ChoosePageAsync(HttpContext context, RequestDelegate next)
    {
        if (context.GetEndpoint() is null && WantsPage(context.Request))
        {
            context.Request.Path = Page;
        }

        return next(context);
    }

    /// <summary>The file provider leaves out a hidden file, but not a file in a hidden folder.</summary>
    private static bool IsHidden(PathString path) => path.ToString().Contains("/.", StringComparison.Ordinal);

    private static bool WantsPage(HttpRequest request) =>
        HttpMethods.IsGet(request.Method)
        && !request.Path.StartsWithSegments(ApiPath, StringComparison.Ordinal)
        && request.Headers.Accept.ToString().Contains(HtmlType, StringComparison.Ordinal);

    private static void SetHeaders(StaticFileResponseContext file)
    {
        var response = file.Context.Response;
        response.Headers.CacheControl = file.Context.Request.Path == Page ? "no-cache" : KeepForAYear;
        if (response.StatusCode == StatusCodes.Status304NotModified)
        {
            response.ContentType = null;
        }
    }

    private static FileExtensionContentTypeProvider ContentTypes()
    {
        var types = new FileExtensionContentTypeProvider();
        foreach (var (extension, type) in types.Mappings.ToArray())
        {
            if (type.StartsWith("text/", StringComparison.Ordinal))
            {
                types.Mappings[extension] = $"{type}; charset=utf-8";
            }
        }

        types.Mappings[".js"] = "application/javascript; charset=utf-8";
        types.Mappings[".json"] = "application/json; charset=utf-8";
        types.Mappings[".ico"] = "image/vnd.microsoft.icon";

        return types;
    }
}
