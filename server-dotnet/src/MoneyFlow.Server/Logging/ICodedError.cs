namespace MoneyFlow.Server.Logging;

/// <summary>An error that names its kind with a code, which a log may show.</summary>
internal interface ICodedError
{
    /// <summary>The code; it holds no private value.</summary>
    string Code { get; }
}
