using MoneyFlow.Server.DataFingerprint;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.DataFingerprint;

/// <summary>Works on a database of version 11 with a few invented rows.</summary>
public abstract class FingerprintTest(EmptyTestDatabase test) : IClassFixture<EmptyTestDatabase>, IAsyncLifetime
{
    private protected EmptyTestDatabase Test { get; } = test;

    public virtual async ValueTask InitializeAsync()
    {
        await Test.ResetAsync();
        await Test.Migrator().UpAsync(11);
        await RunAsync(
            "INSERT INTO users (name, username, password_hash) VALUES ('ZZ-user', 'zz-user', 'ZZ-hash')",
            "INSERT INTO categories (user_id, name) VALUES (1, 'ZZ-food')",
            "INSERT INTO tags (user_id, name) VALUES (1, 'ZZ-coffee'), (1, 'ZZ-tea')",
            """
            INSERT INTO storages (user_id, name, kind) VALUES (1, 'ZZ-bank', 'bank_account'), (1, 'ZZ-box', 'vault')
            """,
            """
            INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor) VALUES (1, 1, 'UAH', 900)
            """,
            """
            INSERT INTO records (user_id, category_id, occurred_on, period_start, period_end, amount_minor,
                                 currency, direction, label, storage_id)
              VALUES (1, 1, '2026-11-20', '2026-11-16', '2026-12-15', 4200, 'UAH', 'spend', 'ZZ-note', 1),
                     (1, 1, '2026-11-21', '2026-11-16', '2026-12-15', 700, 'USD', 'income', NULL, NULL)
            """,
            "INSERT INTO record_tags (user_id, record_id, tag_id) VALUES (1, 1, 1)",
            """
            INSERT INTO category_plans (user_id, category_id, period_month, currency, amount_minor)
              VALUES (1, 1, '2026-11-01', 'UAH', 5000)
            """
        );
    }

    public virtual ValueTask DisposeAsync()
    {
        GC.SuppressFinalize(this);

        return ValueTask.CompletedTask;
    }

    private protected Task<IReadOnlyDictionary<string, string>> TakeAsync() => Fingerprint.TakeAsync(Test.Database);

    private protected async Task RunAsync(params string[] statements)
    {
        foreach (var statement in statements)
        {
            await Test.Database.ExecuteAsync(statement);
        }
    }

    /// <summary>Runs a change and names the parts that it changed.</summary>
    private protected async Task<IReadOnlyList<string>> ChangedByAsync(params string[] statements)
    {
        var before = await TakeAsync();
        await RunAsync(statements);

        return Fingerprint.Differing(before, await TakeAsync());
    }

    /// <summary>Takes the schema to a version and names the parts that this changed.</summary>
    private protected async Task<IReadOnlyList<string>> ChangedByMigrationsAsync(int version)
    {
        var before = await TakeAsync();
        await Test.Migrator().UpAsync(version);

        return Fingerprint.Differing(before, await TakeAsync());
    }
}
