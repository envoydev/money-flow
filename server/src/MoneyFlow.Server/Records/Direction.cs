namespace MoneyFlow.Server.Records;

/// <summary>What the money of a record does; the names are those of `records.direction`.</summary>
internal enum Direction
{
    Income = 0,
    Spend = 1,
    Transfer = 2,
    CarryOver = 3,
    Planned = 4,
}

/// <summary>Reads a direction from its stored name.</summary>
internal static class Directions
{
    /// <summary>Reads a direction that a client sent.</summary>
    /// <param name="name">The name.</param>
    /// <returns>The direction, or null for another text.</returns>
    public static Direction? Find(string name) =>
        name switch
        {
            "income" => Direction.Income,
            "spend" => Direction.Spend,
            "transfer" => Direction.Transfer,
            "carry_over" => Direction.CarryOver,
            "planned" => Direction.Planned,
            _ => null,
        };

    /// <summary>Reads a direction of the database.</summary>
    /// <param name="stored">The name.</param>
    /// <returns>The direction.</returns>
    /// <exception cref="ArgumentOutOfRangeException">There is no such direction.</exception>
    public static Direction Parse(string stored) =>
        Find(stored) ?? throw new ArgumentOutOfRangeException(nameof(stored), stored, "unknown direction of a record");
}
