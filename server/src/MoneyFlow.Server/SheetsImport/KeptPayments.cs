namespace MoneyFlow.Server.SheetsImport;

/// <summary>Puts the payments that the user made in the app back on the new records.</summary>
internal static class KeptPayments
{
    /// <summary>Marks a bill as paid again while the sheet still plans it.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="paid">The paid bills, with the ids of the new sheets.</param>
    /// <param name="records">The new records.</param>
    /// <returns>How many bills are paid again.</returns>
    public static Task<int> RestoreAsync(ImportScope scope, IReadOnlyList<PaidBill> paid, ImportedRecords records) =>
        scope.ExecuteAsync(
            """
            UPDATE records AS r
               SET direction = 'spend', paid_on = k.paid_on, storage_id = k.storage_id
              FROM unnest($2::bigint[], $3::date[], $4::bigint[]) AS k (record_id, paid_on, storage_id)
             WHERE r.id = k.record_id AND r.user_id = $1 AND r.direction = 'planned'
            """,
            paid.Select(bill => records.IdOf(bill.ExtractId)),
            paid.Select(bill => bill.PaidOn),
            paid.Select(bill => bill.StorageId)
        );

    /// <summary>
    /// Names the saving that paid again. It outlives the payment: a sheet that says spent does not know which saving
    /// paid.
    /// </summary>
    /// <param name="scope">The import.</param>
    /// <param name="fromSaving">The spends, with the ids of the new sheets.</param>
    /// <param name="records">The new records.</param>
    /// <returns>A task.</returns>
    public static Task RestoreSavingsAsync(
        ImportScope scope,
        IReadOnlyList<PaidFromSaving> fromSaving,
        ImportedRecords records
    ) =>
        scope.ExecuteAsync(
            """
            UPDATE records AS r
               SET saving_id = k.saving_id
              FROM unnest($2::bigint[], $3::bigint[]) AS k (record_id, saving_id)
             WHERE r.id = k.record_id AND r.user_id = $1 AND r.direction = 'spend'
               AND r.saving_id IS NULL AND r.storage_id IS NULL
            """,
            fromSaving.Select(spend => records.IdOf(spend.ExtractId)),
            fromSaving.Select(spend => spend.SavingId)
        );
}
