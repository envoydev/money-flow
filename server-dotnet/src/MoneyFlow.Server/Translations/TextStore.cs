using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Translations;

/// <summary>How many texts a load added, changed and found equal.</summary>
internal sealed record SavedTexts(int Added, int Changed, int Same);

/// <summary>What a load of a file did.</summary>
/// <param name="Saved">The counts of the file.</param>
/// <param name="Untranslated">How many texts of the user still have no Ukrainian text.</param>
internal sealed record TranslatedFile(SavedTexts Saved, int Untranslated);

/// <summary>The Ukrainian texts in the database.</summary>
internal static class TextStore
{
    /// <summary>Saves the texts for one user, all of them or none.</summary>
    /// <param name="database">The database.</param>
    /// <param name="username">The normalized name of the user.</param>
    /// <param name="load">The texts, and whether they are only counted.</param>
    /// <returns>The counts, or null when there is no such user.</returns>
    public static Task<TranslatedFile?> TranslateAsync(Database database, string username, TextLoad load) =>
        database.InTransactionAsync(
            async session =>
            {
                var users = await session.QueryAsync(
                    "SELECT id FROM users WHERE username = $1 FOR SHARE",
                    row => row.Number("id"),
                    username
                );
                if (users.Count == 0)
                {
                    return null;
                }

                var saved = await SaveAsync(session, users[0], load.Texts);

                return new TranslatedFile(saved, (await UntranslatedAsync(session, users[0])).Count);
            },
            _ => !load.DryRun
        );

    /// <summary>Finds the different texts with a Cyrillic letter that have no Ukrainian text yet.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <returns>The texts.</returns>
    public static Task<IReadOnlyList<string>> UntranslatedAsync(ISqlSession session, long userId) =>
        session.QueryAsync(
            """
            SELECT s.original
              FROM (SELECT label AS original FROM records WHERE user_id = $1
                    UNION
                    SELECT label FROM balances WHERE user_id = $1) AS s
             WHERE s.original ~ '[\u0400-\u04FF]'
               AND NOT EXISTS (SELECT 1 FROM text_translations AS x
                                WHERE x.user_id = $1 AND x.original = s.original)
            """,
            row => row.Text("original"),
            userId
        );

    /// <summary>Saves texts as a step of a transaction.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="texts">The texts, each original once.</param>
    /// <returns>The counts.</returns>
    public static async Task<SavedTexts> SaveAsync(
        ISqlSession session,
        long userId,
        IReadOnlyList<TextTranslation> texts
    )
    {
        var written = await session.QueryAsync(
            """
            INSERT INTO text_translations AS x (user_id, original, uk)
            SELECT $1, * FROM unnest($2::text[], $3::text[])
            ON CONFLICT (user_id, original)
              DO UPDATE SET uk = EXCLUDED.uk, updated_at = now() WHERE x.uk <> EXCLUDED.uk
            RETURNING old.original IS NULL AS added
            """,
            row => row.Flag("added"),
            userId,
            texts.Select(text => text.Original),
            texts.Select(text => text.Uk)
        );
        var added = written.Count(isNew => isNew);

        return new SavedTexts(added, written.Count - added, texts.Count - written.Count);
    }
}

/// <summary>A file of texts to load.</summary>
/// <param name="Texts">The texts.</param>
/// <param name="DryRun">Whether they are only counted.</param>
internal sealed record TextLoad(IReadOnlyList<TextTranslation> Texts, bool DryRun);
