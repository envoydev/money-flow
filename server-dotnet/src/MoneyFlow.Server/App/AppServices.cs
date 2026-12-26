using MoneyFlow.Server.Account;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Bills;
using MoneyFlow.Server.Budget;
using MoneyFlow.Server.Moves;
using MoneyFlow.Server.Names;
using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Records;
using MoneyFlow.Server.Savings;
using MoneyFlow.Server.Storages;
using MoneyFlow.Server.Totals;
using MoneyFlow.Server.Workbook;

namespace MoneyFlow.Server.App;

/// <summary>The services that the routes take as parameters.</summary>
internal static class AppServices
{
    /// <summary>Adds every service. Each one lives as long as the app and keeps no state of a request.</summary>
    /// <param name="services">The services of the app.</param>
    /// <param name="setup">What the app is built from.</param>
    public static void Add(IServiceCollection services, AppSetup setup)
    {
        services.AddSingleton(setup.Time);
        services.AddSingleton(setup.Mail);
        // Made here and not by the container, because the one who made the connections closes them.
        services.AddSingleton(setup.Database);
        services.AddSingleton<SessionStore>();
        services.AddSingleton<PasswordWork>();
        services.AddSingleton<PasswordLimits>();
        services.AddSingleton<CurrentPassword>();
        services.AddSingleton<EmailStore>();
        services.AddSingleton<ResetStore>();
        services.AddSingleton<ResetMailer>();
        services.AddSingleton<StorageStore>();
        services.AddSingleton<PeriodStore>();
        services.AddSingleton<NameLists>();
        services.AddSingleton<NameChanges>();
        services.AddSingleton<SumsStore>();
        services.AddSingleton<RecordStore>();
        services.AddSingleton<RecordChanges>();
        services.AddSingleton<TotalsStore>();
        services.AddSingleton<BudgetStore>();
        services.AddSingleton<MoveStore>();
        services.AddSingleton<SavingsStore>();
        services.AddSingleton<BillStore>();
        services.AddSingleton<CellStore>();
        services.AddSingleton<FileCheckStore>();
        ApiRoutes.Add(services);
    }
}
