using System.Globalization;

namespace MoneyFlow.Server.Db;

/// <summary>
/// Days as the text `YYYY-MM-DD`. A PostgreSQL date can pass the year 9999, which the date types of .NET cannot hold.
/// </summary>
internal static class CivilDay
{
    private const int DaysPerEra = 146_097;
    private const int YearsPerEra = 400;
    private const int EpochShift = 730_425;

    /// <summary>Spells the day that PostgreSQL sends.</summary>
    /// <param name="days">The days since 2000-01-01.</param>
    /// <returns>The day; the year has 4 digits or more.</returns>
    /// <exception cref="ArgumentOutOfRangeException">The day is before the year 1 or infinite.</exception>
    public static string FromPostgres(int days)
    {
        ArgumentOutOfRangeException.ThrowIfEqual(days, int.MaxValue);
        // Counted from 0000-03-01, so a leap day is the last day of its year.
        var shifted = (long)days + EpochShift;
        ArgumentOutOfRangeException.ThrowIfLessThan(shifted, 306);
        var era = shifted / DaysPerEra;
        var dayOfEra = shifted % DaysPerEra;
        var yearOfEra = (dayOfEra - dayOfEra / 1460 + dayOfEra / 36_524 - dayOfEra / 146_096) / 365;
        var dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100);
        var monthFromMarch = (5 * dayOfYear + 2) / 153;
        var day = dayOfYear - (153 * monthFromMarch + 2) / 5 + 1;
        var month = monthFromMarch < 10 ? monthFromMarch + 3 : monthFromMarch - 9;
        var year = yearOfEra + era * YearsPerEra + (month <= 2 ? 1 : 0);

        return string.Create(CultureInfo.InvariantCulture, $"{year:D4}-{month:D2}-{day:D2}");
    }
}
