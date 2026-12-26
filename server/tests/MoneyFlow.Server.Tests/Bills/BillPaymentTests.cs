using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Bills;

public sealed class BillPaymentTests(TestDatabase test) : BillTest(test)
{
    [Fact]
    public async Task Give_Everything_Back_When_A_Payment_From_An_Account_Is_Undone()
    {
        var id = await AddAsync(Planned);
        var bank = await AddAccountAsync(Alice);

        var paid = await PayAsync(id, new { paidOn = "2026-12-02", storageId = bank });

        Assert.Equal($"paid 2026-12-02 spend {bank} - 2026-12-01", StateOf(paid));
        Assert.EndsWith(
            """
            ,"status":"paid","paidOn":"2026-12-02"}
            """,
            paid.Text,
            StringComparison.Ordinal
        );
        Assert.Equal(-500, await BalanceAsync());
        Assert.Equal("to_pay - planned - - 2026-12-01", StateOf(await UndoAsync(id)));
        Assert.Equal(0, await BalanceAsync());
    }

    [Fact]
    public async Task Give_Everything_Back_When_A_Payment_From_A_Saving_Is_Undone()
    {
        await AddSavingAsync(Alice, "savings:ZZ-car");
        var id = await AddAsync(Planned);

        var paid = await PayAsync(id, new { paidOn = "2026-12-02", saving = "SAVINGS:ZZ-car" });

        Assert.Equal("paid 2026-12-02 spend - savings:ZZ-car 2026-12-01", StateOf(paid));
        Assert.Equal(-500, await SavedAsync());
        Assert.Equal("to_pay - planned - - 2026-12-01", StateOf(await UndoAsync(id)));
        Assert.Equal(0, await SavedAsync());
    }

    [Fact]
    public async Task Undo_A_Payment_When_Its_Saving_Was_Named_Later()
    {
        await AddSavingAsync(Alice, "savings:ZZ-car");
        var id = await AddAsync(Planned);
        await PayAsync(id);
        await Test.Database.ExecuteAsync(
            "UPDATE records SET saving_id = (SELECT id FROM categories WHERE kind = 'savings') WHERE id = $1",
            id
        );

        Assert.Equal("to_pay - planned - - 2026-12-01", StateOf(await UndoAsync(id)));
    }

    [Fact]
    public async Task Pay_And_Undo_When_The_Account_Was_Changed_On_The_Page_Of_The_Record()
    {
        var id = await AddAsync(Planned);
        await SetBasisAsync(id, "cleared");

        var bank = await AddAccountAsync(Alice);
        Assert.StartsWith(
            "paid ",
            StateOf(await PayAsync(id, new { paidOn = "2026-12-02", storageId = bank })),
            StringComparison.Ordinal
        );
        Assert.Equal(-500, await BalanceAsync());
        await SetBasisAsync(id, "chosen");

        Assert.StartsWith("to_pay ", StateOf(await UndoAsync(id)), StringComparison.Ordinal);
        Assert.Equal(0, await BalanceAsync());
    }

    [Fact]
    public async Task Pay_Nothing_When_The_Saving_Cannot_Pay()
    {
        await AddSavingAsync(Alice, "savings:ZZ-car");
        await AddSavingAsync(Bob, "savings:ZZ-bob");
        var id = await AddAsync(Planned);
        var bank = await AddAccountAsync(Alice);

        AssertRefused(
            await PayAsync(
                id,
                new
                {
                    paidOn = "2026-12-02",
                    storageId = bank,
                    saving = "savings:ZZ-car",
                }
            ),
            HttpStatusCode.BadRequest,
            "saving_needs_spend"
        );
        AssertRefused(
            await PayAsync(id, new { paidOn = "2026-12-02", saving = "savings:ZZ-bob" }),
            HttpStatusCode.BadRequest,
            "saving_unknown"
        );
        Assert.Equal("to_pay", (await StatusesAsync())[id]);
    }

    [Fact]
    public async Task Refuse_The_Saving_When_The_Bill_Is_In_Another_One()
    {
        await AddSavingAsync(Alice, "savings:ZZ-car");
        var id = await AddAsync(Planned with { Category = "savings:ZZ-boat" });

        AssertRefused(
            await PayAsync(id, new { paidOn = "2026-12-02", saving = "savings:ZZ-car" }),
            HttpStatusCode.BadRequest,
            "saving_needs_spend"
        );
    }

    [Fact]
    public async Task Answer_A_Second_Click_Like_The_First_When_The_Payment_Differs()
    {
        var id = await AddAsync(Planned);
        var bank = await AddAccountAsync(Alice);

        await PayAsync(id, new { paidOn = "2026-12-02", storageId = bank });
        var again = await PayAsync(id, new { paidOn = "2026-12-05" });

        Assert.Equal($"paid 2026-12-02 spend {bank} - 2026-12-01", StateOf(again));
        await UndoAsync(id);
        Assert.Equal("to_pay - planned - - 2026-12-01", StateOf(await UndoAsync(id)));
    }

    [Fact]
    public async Task Keep_A_Paid_Bill_In_The_List_When_Its_Category_Is_The_Users_Own()
    {
        var id = await AddAsync(Planned with { Category = "ZZ-car" });

        await PayAsync(id);

        Assert.Equal("paid", Assert.Single(await StatusesAsync()).Value);
    }

    [Fact]
    public async Task Change_Nothing_When_The_Record_Was_Never_Planned()
    {
        var id = await AddAsync(Planned with { Direction = "spend" });

        AssertRefused(await PayAsync(id), HttpStatusCode.Conflict, "bill_not_planned");
        AssertRefused(await UndoAsync(id), HttpStatusCode.Conflict, "bill_not_planned");
        Assert.Equal(
            System.Text.Json.JsonValueKind.Null,
            Assert.Single(await ListAsync()).GetProperty("paidOn").ValueKind
        );
    }

    [Fact]
    public async Task Hide_The_Rows_Of_Another_User_When_Their_Ids_Are_Sent()
    {
        var bobs = await AddAsync(Planned, Bob);
        var own = await AddAsync(Planned);
        var bobsBank = await AddAccountAsync(Bob);

        AssertRefused(await PayAsync(bobs), HttpStatusCode.NotFound, "record_missing");
        AssertRefused(await UndoAsync(bobs), HttpStatusCode.NotFound, "record_missing");
        AssertRefused(
            await PayAsync(own, new { paidOn = "2026-12-02", storageId = bobsBank }),
            HttpStatusCode.BadRequest,
            "storage_unknown"
        );
    }

    [Theory]
    [InlineData("{}", "request_invalid")]
    [InlineData("""{"paidOn":"2026-02-30"}""", "not_a_day")]
    [InlineData("""{"paidOn":"2026-12-02","amountMinor":5}""", "request_invalid")]
    [InlineData("""{"paidOn":"2026-12-02","storageId":0}""", "request_invalid")]
    [InlineData("""{"paidOn":"2026-12-02","saving":"  "}""", "name_blank")]
    public async Task Refuse_A_Payment_When_Its_Body_Is_Wrong(string body, string reason) =>
        AssertRefused(await PayAsync(await AddAsync(Planned), TestApp.Json(body)), HttpStatusCode.BadRequest, reason);

    private Task<int> SetBasisAsync(long id, string basis) =>
        Test.Database.ExecuteAsync("UPDATE records SET storage_basis = $2 WHERE id = $1", id, basis);
}
