using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Periods;

public sealed class NameListTests(TestDatabase test) : PeriodTest(test)
{
    private const string Names = "/api/names";

    [Fact]
    public async Task List_Every_Sheet_Category_When_Only_Some_Are_Stored()
    {
        await AddAsync(new RecordSeed(Day, 1, Category: "ZZ-custom") { Labels = ["ZZ-food"] });
        await AddAsync(new RecordSeed(Day, 1, "transfer", "savings:ZZ-USD"));
        await AddAsync(new RecordSeed(Day, 1, Category: "Daily"));
        await AddAsync(new RecordSeed(Day, 1, Category: "ZZ-bob") { Labels = ["ZZ-bob"] }, Bob);
        await Test.Database.ExecuteAsync(
            "UPDATE categories SET icon = 'cart-shopping', name_uk = 'ЗЗ-Щодня' WHERE lower(name) = 'daily'"
        );
        await Test.Database.ExecuteAsync("UPDATE tags SET name_uk = 'ЗЗ-Їжа' WHERE name = 'ZZ-food'");

        Assert.Equal(
            """
            {"categories":[{"name":"income","kind":"sheet","icon":null,"nameUk":null},{"name":"carry_over","kind":"sheet","icon":null,"nameUk":null},{"name":"mandatory","kind":"sheet","icon":null,"nameUk":null},{"name":"planned","kind":"sheet","icon":null,"nameUk":null},{"name":"subscriptions","kind":"sheet","icon":null,"nameUk":null},{"name":"daily","kind":"sheet","icon":"cart-shopping","nameUk":"ЗЗ-Щодня"},{"name":"personal","kind":"sheet","icon":null,"nameUk":null},{"name":"apartment","kind":"sheet","icon":null,"nameUk":null},{"name":"cash_ledger","kind":"sheet","icon":null,"nameUk":null},{"name":"savings:ZZ-USD","kind":"savings","icon":null,"nameUk":null},{"name":"ZZ-custom","kind":"custom","icon":null,"nameUk":null}],"labels":[{"name":"ZZ-food","nameUk":"ЗЗ-Їжа"}]}
            """,
            await ReadAsync(Names)
        );
    }

    [Fact]
    public async Task List_A_Label_When_Only_The_Category_With_Its_Name_Carries_It()
    {
        await AddAsync(new RecordSeed(Day, 1, Category: "ZZ-Car") { Labels = ["ZZ-Car"] });

        Assert.Equal("""[{"name":"ZZ-Car","nameUk":null}]""", await LabelsAsync());
    }

    [Fact]
    public async Task List_A_Label_Of_A_Category_When_A_Record_Outside_It_Carries_It()
    {
        await AddAsync(new RecordSeed(Day, 1, Category: "daily") { Labels = ["daily", "subscriptions", "pot"] });

        Assert.Equal("""[{"name":"subscriptions","nameUk":null}]""", await LabelsAsync());
    }

    private async Task<string> LabelsAsync()
    {
        var text = await ReadAsync(Names);

        return text[(text.IndexOf("\"labels\":", StringComparison.Ordinal) + "\"labels\":".Length)..^1];
    }
}
