using MoneyFlow.Server.DataFingerprint;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.DataFingerprint;

public sealed class FingerprintTests(EmptyTestDatabase test) : FingerprintTest(test)
{
    private const string Records = "records, records by sheet cell";

    [Fact]
    public async Task Change_Nothing_When_The_New_Migrations_Run()
    {
        var before = await TakeAsync();
        Assert.Equal(before, await TakeAsync());

        Assert.Empty(await ChangedByMigrationsAsync(23));
    }

    [Theory]
    [InlineData(
        "UPDATE records SET amount_minor = 4201 WHERE id = 1",
        "records, records by sheet cell, period totals, account balances"
    )]
    [InlineData("UPDATE records SET label = 'ZZ-other' WHERE id = 1", Records)]
    [InlineData("UPDATE records SET occurred_on = '2026-11-22' WHERE id = 1", Records)]
    [InlineData("UPDATE record_tags SET tag_id = 2 WHERE record_id = 1", "record labels, labels by sheet cell")]
    [InlineData("UPDATE records SET counted = FALSE WHERE id = 1", "records, records by sheet cell, period totals")]
    [InlineData("UPDATE records SET storage_id = 2 WHERE id = 1", "records, records by sheet cell, account balances")]
    [InlineData("UPDATE category_plans SET amount_minor = 1", "plans")]
    [InlineData("UPDATE users SET period_start_day = 5", "settings")]
    [InlineData("DELETE FROM record_tags", "rows record_tags, record labels, labels by sheet cell")]
    public async Task Name_Only_The_Parts_A_Change_Is_In_When_The_Schema_Is_Old(string change, string parts) =>
        Assert.Equal(parts, string.Join(", ", await ChangedByAsync(change)));

    [Theory]
    [InlineData("UPDATE records SET paid_on = '2026-11-25' WHERE id = 1", Records)]
    [InlineData("UPDATE records SET bank_ref = 'zz-1' WHERE id = 1", Records)]
    [InlineData(
        "INSERT INTO savings_goals (user_id, category_id, currency, target_minor) VALUES (1, 1, 'UAH', 900)",
        "rows savings_goals, savings goals"
    )]
    [InlineData("UPDATE categories SET icon = 'cart' WHERE id = 1", "names of categories and labels")]
    [InlineData("UPDATE categories SET name_uk = 'ЗЗ-Їжа' WHERE id = 1", "Ukrainian names")]
    [InlineData("UPDATE tags SET name_uk = 'ЗЗ-пальне' WHERE id = 1", "Ukrainian names")]
    public async Task Name_Only_The_Parts_A_Change_Is_In_When_The_Schema_Is_New(string change, string parts)
    {
        await Test.Migrator().UpAsync();

        Assert.Equal(parts, string.Join(", ", await ChangedByAsync(change)));
    }

    [Fact]
    public async Task Name_The_Ukrainian_Texts_When_One_Changes()
    {
        await Test.Migrator().UpAsync();
        await RunAsync("INSERT INTO text_translations (user_id, original, uk) VALUES (1, 'ЗЗ-хлеб', 'ЗЗ-хліб')");

        Assert.Equal(["Ukrainian texts"], await ChangedByAsync("UPDATE text_translations SET uk = 'ЗЗ-булка'"));
    }

    [Fact]
    public async Task Name_The_Emails_When_One_Changes()
    {
        await Test.Migrator().UpAsync();
        await RunAsync("INSERT INTO user_emails (user_id, email, confirmed_at) VALUES (1, 'a@zz.test', now())");

        Assert.Equal(["emails"], await ChangedByAsync("UPDATE user_emails SET email = 'b@zz.test'"));
    }

    [Theory]
    [InlineData(18, "text_translations", "Ukrainian texts")]
    [InlineData(19, "user_emails", "emails")]
    public async Task Give_No_Rows_When_The_Table_Came_Later(int version, string table, string part)
    {
        await Test.Migrator().UpAsync(version);

        var parts = await TakeAsync();

        Assert.Equal("0", parts[$"rows {table}"]);
        Assert.StartsWith("0 ", parts[part], StringComparison.Ordinal);
    }

    [Fact]
    public async Task Name_The_Records_When_One_Came_Back()
    {
        await Test.Migrator().UpAsync();
        await RunAsync("UPDATE records SET counted = FALSE WHERE id = 1");

        Assert.Equal(
            Records,
            string.Join(", ", await ChangedByAsync("UPDATE records SET came_back = TRUE WHERE id = 1"))
        );
    }

    [Fact]
    public async Task Name_The_Records_When_A_Saving_Pays_One()
    {
        await Test.Migrator().UpAsync(20);
        Assert.Empty(await ChangedByMigrationsAsync(21));
        await RunAsync(
            "INSERT INTO categories (user_id, name) VALUES (1, 'savings:ZZ')",
            "UPDATE records SET storage_id = NULL WHERE id = 1"
        );

        var changed = await ChangedByAsync(
            "UPDATE records SET saving_id = (SELECT id FROM categories WHERE name = 'savings:ZZ') WHERE id = 1"
        );

        Assert.Equal(Records, string.Join(", ", changed));
    }

    [Fact]
    public async Task Name_The_Records_When_An_Account_Is_Filled_In()
    {
        await Test.Migrator().UpAsync(21);
        Assert.Empty(await ChangedByMigrationsAsync(22));
        await RunAsync("UPDATE records SET storage_id = NULL WHERE id = 1");

        var changed = await ChangedByAsync(
            "UPDATE records SET storage_id = (SELECT min(id) FROM storages), storage_basis = 'guess' WHERE id = 1"
        );

        Assert.Equal(Records, string.Join(", ", changed));
    }

    [Fact]
    public async Task Name_The_Records_When_Only_The_Reason_Of_An_Account_Changes()
    {
        await Test.Migrator().UpAsync(22);
        await RunAsync("UPDATE records SET storage_basis = 'guess' WHERE id = 1");

        Assert.Equal(
            Records,
            string.Join(", ", await ChangedByAsync("UPDATE records SET storage_basis = 'bank' WHERE id = 1"))
        );
    }

    [Fact]
    public void Count_A_Part_As_Different_When_One_Side_Lacks_It()
    {
        var one = new Dictionary<string, string>(StringComparer.Ordinal) { ["a"] = "1" };
        var two = new Dictionary<string, string>(StringComparer.Ordinal) { ["a"] = "1", ["b"] = "2" };

        Assert.Equal(["b"], Fingerprint.Differing(two, one));
        Assert.Equal(["b"], Fingerprint.Differing(one, two));
    }
}
