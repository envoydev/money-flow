using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Names;

/// <summary>Adds and changes categories and labels. No line of the log has a name in it.</summary>
/// <param name="log">The log.</param>
/// <param name="database">The database.</param>
/// <param name="changes">Changes names that are there.</param>
internal sealed class NameRoutes(ILogger<NameRoutes> log, Database database, NameChanges changes) : IRoutes
{
    private const string CategoriesPath = "/api/categories";
    private const string LabelsPath = "/api/labels";

    private static readonly TextLength Typed = new(0, 200);
    private static readonly TextLength IconKey = new(1, 40);

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapPost(CategoriesPath, AddCategoryAsync);
        routes.MapPatch(CategoriesPath, ChangeCategoryAsync);
        routes.MapPost(LabelsPath, AddLabelAsync);
        routes.MapPatch(LabelsPath, ChangeLabelAsync);
    }

    private async Task<IResult> AddCategoryAsync(SignedIn who, RequestInput input)
    {
        var (typed, typedUkrainian) = ReadNew(input);
        var name = NameText.Category(typed);
        var ukrainian = NameText.Ukrainian(typedUkrainian);
        var added = await NameStore.Categories.AddAsync(database, who.UserId, name, ukrainian);
        if (added.Created)
        {
            log.Info("category created", ("userId", who.UserId), ("categoryId", added.Id));
        }

        return Answer(added);
    }

    private async Task<IResult> AddLabelAsync(SignedIn who, RequestInput input)
    {
        var (typed, typedUkrainian) = ReadNew(input);
        var name = NameText.Label(typed);
        var ukrainian = NameText.Ukrainian(typedUkrainian);
        var added = await NameStore.Labels.AddAsync(database, who.UserId, name, ukrainian);
        if (added.Created)
        {
            log.Info("label created", ("userId", who.UserId), ("tagId", added.Id));
        }

        return Answer(added);
    }

    private async Task<IResult> ChangeCategoryAsync(SignedIn who, RequestInput input)
    {
        var fields = input.Fields("name", "icon", "nameUk");
        var name = fields.Text("name", Typed);
        var icon = fields.NullableText("icon", IconKey);
        var typed = fields.NullableText("nameUk", Typed);
        if (fields.Count < 2 || (icon is not null && !icon.All(sign => char.IsAsciiLetterLower(sign) || sign == '-')))
        {
            throw ApiError.WrongShape();
        }

        var change = new CategoryChange(fields.Has("icon"), icon, fields.Has("nameUk"), NameText.Ukrainian(typed));
        var changed = await changes.ChangeCategoryAsync(who.UserId, name, change)
            ?? throw ApiError.Missing(Reason.CategoryMissing, "No such category.");
        LogChange(who, changed, change);

        return ApiAnswer.Ok(new CategoryAnswer(changed.Name, changed.Icon, changed.NameUk));
    }

    private async Task<IResult> ChangeLabelAsync(SignedIn who, RequestInput input)
    {
        var fields = input.Fields("name", "nameUk");
        var name = fields.Text("name", Typed);
        var typed = fields.NullableText("nameUk", Typed);
        if (!fields.Has("nameUk"))
        {
            throw ApiError.WrongShape();
        }

        var ukrainian = NameText.Ukrainian(typed);
        var changed = await changes.SetLabelTextAsync(who.UserId, name, ukrainian)
            ?? throw ApiError.Missing(Reason.LabelMissing, "No such label.");
        log.Info("label Ukrainian name changed", ("userId", who.UserId), ("tagId", changed.Id));

        return ApiAnswer.Ok(new LabelAnswer(changed.Name, ukrainian));
    }

    private static (string Name, string? Ukrainian) ReadNew(RequestInput input)
    {
        var fields = input.Fields("name", "nameUk");

        return (fields.Text("name", Typed), fields.NullableText("nameUk", Typed));
    }

    private static IResult Answer(AddedName added)
    {
        var body = new AddedAnswer(added.Name, added.Created);

        return added.Created ? ApiAnswer.Created(body) : ApiAnswer.Ok(body);
    }

    private void LogChange(SignedIn who, ChangedCategory changed, CategoryChange change)
    {
        if (change.SetsIcon)
        {
            log.Info("category icon changed", ("userId", who.UserId), ("categoryId", changed.Id));
        }

        if (change.SetsUkrainian)
        {
            log.Info("category Ukrainian name changed", ("userId", who.UserId), ("categoryId", changed.Id));
        }
    }

    private sealed record AddedAnswer(string Name, bool Created);

    private sealed record CategoryAnswer(string Name, string? Icon, string? NameUk);

    private sealed record LabelAnswer(string Name, string? NameUk);
}
