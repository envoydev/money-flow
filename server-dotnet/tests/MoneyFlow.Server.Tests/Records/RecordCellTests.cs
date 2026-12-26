using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>Records made from sheet cells.</summary>
public sealed class RecordCellTests(TestDatabase test) : RecordRoutesTest(test)
{
    private int _cells;

    [Fact]
    public async Task Link_A_Record_To_An_Open_Cell_Once()
    {
        var cell = await CellAsync(Alice.Id);

        var first = await RecordAsync(cell);
        var second = await RecordAsync(cell);

        Assert.Equal(cell, BodyOf(first, HttpStatusCode.Created).GetProperty("unsettledCellId").GetInt64());
        AssertRefused(second, HttpStatusCode.Conflict, "cell_settled");
    }

    [Fact]
    public async Task Give_A_Cell_To_One_Of_The_Records_Sent_At_Once()
    {
        for (var round = 0; round < 10; round++)
        {
            var cell = await CellAsync(Alice.Id);

            var answers = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => RecordAsync(cell)));

            Assert.Single(answers, answer => answer.Status == HttpStatusCode.Created);
            var refused = answers.Where(answer => answer.Status != HttpStatusCode.Created).ToList();
            Assert.Equal(3, refused.Count);
            Assert.All(refused, answer => AssertRefused(answer, HttpStatusCode.Conflict, "cell_settled"));
        }
    }

    [Fact]
    public async Task Refuse_A_Cell_That_Was_Dismissed()
    {
        var cell = await CellAsync(Alice.Id);
        await Test.Database.ExecuteAsync("UPDATE unsettled_cells SET dismissed_at = now() WHERE id = $1", cell);

        AssertRefused(await RecordAsync(cell), HttpStatusCode.Conflict, "cell_settled");
    }

    [Fact]
    public async Task Answer_404_When_The_Cell_Is_Of_Another_User()
    {
        var cell = await CellAsync(Bob.Id);

        AssertRefused(await RecordAsync(cell), HttpStatusCode.NotFound, "cell_missing");
    }

    private Task<TestAnswer> RecordAsync(long cell) => CreateAsync($$"""{"unsettledCellId":{{cell}}}""");

    private Task<long> CellAsync(long userId) =>
        InsertAsync(
            """
            INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question)
            VALUES ($1, 'ZZ-2026/ZZ-sheet.xlsx', 'ZZ-sheet', $2, 'ZZ-seen', 'ZZ-question') RETURNING id
            """,
            userId,
            $"C{++_cells}"
        );
}
