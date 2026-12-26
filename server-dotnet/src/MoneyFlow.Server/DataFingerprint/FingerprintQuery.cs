namespace MoneyFlow.Server.DataFingerprint;

/// <summary>One part of a fingerprint.</summary>
/// <param name="Name">The name on the printed line.</param>
/// <param name="Sql">The statement that reads its rows in a fixed order.</param>
/// <param name="AddedTable">A table that an old database does not have; without it the part has no rows.</param>
internal sealed record FingerprintQuery(string Name, string Sql, string? AddedTable = null);
