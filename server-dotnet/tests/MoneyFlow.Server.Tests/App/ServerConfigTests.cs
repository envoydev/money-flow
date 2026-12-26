using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Tests.App;

public sealed class ServerConfigTests
{
    private const string SeedWord = "zz seed words long enough";

    private static readonly Dictionary<string, string?> Base = new(StringComparer.Ordinal)
    {
        ["PGHOST"] = "db",
        ["PGDATABASE"] = "money_flow",
        ["PGUSER"] = "money_flow",
        ["PGPASSWORD"] = "ZZ-pg-value",
        ["TLS_CERT_FILE"] = "/run/secrets/tls_cert",
        ["TLS_KEY_FILE"] = "/run/secrets/tls_key",
    };

    private static readonly Dictionary<string, string?> Mail = new(StringComparer.Ordinal)
    {
        ["SMTP_HOST"] = "smtp.example.test",
        ["SMTP_PORT"] = "465",
        ["SMTP_USER"] = "zz-mailer",
        ["SMTP_PASSWORD"] = "ZZ-smtp-value",
        ["MAIL_FROM"] = "Money Flow <zz-from@example.test>",
        ["APP_URL"] = "https://money.example.test:8443",
    };

    [Fact]
    public void Apply_The_Defaults_When_The_Optional_Settings_Are_Missing()
    {
        var config = Parse();

        Assert.Equal(8443, config.Port);
        Assert.Equal(5432, config.Database.Port);
        Assert.Null(config.StaticDir);
        Assert.Equal("info", config.LogLevel);
    }

    [Fact]
    public void Name_The_Setting_And_No_Value_When_One_Is_Missing()
    {
        var error = Assert.Throws<ConfigError>(() => Parse(("TLS_CERT_FILE", null)));

        Assert.Equal("missing required environment variable TLS_CERT_FILE", error.Message);
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("0")]
    [InlineData("65536")]
    [InlineData("+80")]
    public void Refuse_A_Port_When_It_Is_No_Port_Number(string port)
    {
        var error = Assert.Throws<ConfigError>(() => Parse(("PORT", port)));

        Assert.Equal("environment variable PORT must be a port number", error.Message);
    }

    [Fact]
    public void Read_The_Optional_Settings_When_They_Are_Set()
    {
        var config = Parse(("PORT", "9443"), ("PGPORT", "5433"), ("STATIC_DIR", "/app/browser"), ("LOG_LEVEL", "warn"));

        Assert.Equal(9443, config.Port);
        Assert.Equal(5433, config.Database.Port);
        Assert.Equal("/app/browser", config.StaticDir);
        Assert.Equal("warn", config.LogLevel);
    }

    [Fact]
    public void Have_No_Seed_When_Neither_Seed_Setting_Is_Set() => Assert.Null(Parse().Seed);

    [Fact]
    public void Read_The_Seed_User_When_Both_Settings_Are_Set()
    {
        var config = Parse(("SEED_USERNAME", " ZZ-Owner "), ("SEED_PASSWORD", SeedWord));

        Assert.Equal(new SeedConfig("zz-owner", SeedWord, "/seed"), config.Seed);
    }

    [Fact]
    public void Read_The_Seed_Folder_When_It_Is_Set()
    {
        var config = Parse(("SEED_USERNAME", "zz-owner"), ("SEED_PASSWORD", SeedWord), ("SEED_DIR", "/import"));

        Assert.Equal("/import", config.Seed?.Folder);
    }

    [Theory]
    [InlineData("SEED_USERNAME", "zz-owner", "missing required environment variable SEED_PASSWORD")]
    [InlineData("SEED_PASSWORD", SeedWord, "missing required environment variable SEED_USERNAME")]
    public void Name_The_Other_Seed_Setting_When_Only_One_Is_Set(string name, string value, string message)
    {
        var error = Assert.Throws<ConfigError>(() => Parse((name, value)));

        Assert.Equal(message, error.Message);
    }

    [Theory]
    [InlineData(11, "environment variable SEED_PASSWORD must be at least 12 characters")]
    [InlineData(257, "environment variable SEED_PASSWORD must be at most 256 characters")]
    public void Refuse_A_Seed_Password_When_Its_Length_Is_Wrong(int length, string message)
    {
        var error = Assert.Throws<ConfigError>(() =>
            Parse(("SEED_USERNAME", "zz-owner"), ("SEED_PASSWORD", new string('x', length)))
        );

        Assert.Equal(message, error.Message);
    }

    [Theory]
    [InlineData("Bad Name!")]
    [InlineData("zz-owner\nzz")]
    public void Refuse_A_Seed_Name_When_It_Breaks_The_User_Name_Rule(string username)
    {
        var error = Assert.Throws<ConfigError>(() => Parse(("SEED_USERNAME", username), ("SEED_PASSWORD", SeedWord)));

        Assert.Equal("environment variable SEED_USERNAME must be 3-32 of a-z, 0-9, ., _, -", error.Message);
    }

    [Fact]
    public void Name_All_Six_Mail_Settings_When_None_Is_Set()
    {
        var mail = Parse().Mail;

        Assert.Null(mail.Setup);
        Assert.Equal(
            ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM", "APP_URL"],
            mail.MissingKeys
        );
    }

    [Fact]
    public void Have_Mail_When_All_Six_Settings_Are_Right()
    {
        var mail = ParseMail().Mail;

        Assert.Empty(mail.MissingKeys);
        Assert.Equal(
            new MailSetup(
                new SmtpConfig("smtp.example.test", 465, "zz-mailer", "ZZ-smtp-value"),
                "Money Flow <zz-from@example.test>",
                "https://money.example.test:8443"
            ),
            mail.Setup
        );
    }

    [Theory]
    [InlineData("SMTP_HOST")]
    [InlineData("SMTP_PORT")]
    [InlineData("SMTP_USER")]
    [InlineData("SMTP_PASSWORD")]
    [InlineData("MAIL_FROM")]
    [InlineData("APP_URL")]
    public void Name_One_Mail_Setting_When_It_Alone_Is_Empty(string key)
    {
        var mail = ParseMail((key, string.Empty)).Mail;

        Assert.Null(mail.Setup);
        Assert.Equal([key], mail.MissingKeys);
    }

    [Theory]
    [InlineData("SMTP_PORT", "abc")]
    [InlineData("SMTP_PORT", "0")]
    [InlineData("SMTP_PORT", "65536")]
    [InlineData("MAIL_FROM", "Money Flow")]
    [InlineData("MAIL_FROM", "zz-from@example.test\nBcc: zz-other@example.test")]
    [InlineData("MAIL_FROM", "zz-from@example.test\n")]
    [InlineData("APP_URL", "http://money.example.test")]
    [InlineData("APP_URL", "https://money.example.test/app")]
    [InlineData("APP_URL", "https://money.example.test?a=1")]
    [InlineData("APP_URL", "https://money.example.test#a")]
    [InlineData("APP_URL", "https://zz-user@money.example.test")]
    [InlineData("APP_URL", "money.example.test")]
    [InlineData("APP_URL", "https://money.example.test//")]
    public void Name_The_Mail_Setting_When_Its_Value_Is_Wrong(string key, string value)
    {
        var mail = ParseMail((key, value)).Mail;

        Assert.Null(mail.Setup);
        Assert.Equal([key], mail.MissingKeys);
    }

    [Theory]
    [InlineData("https://ZZ-Mac.local:8443", "https://zz-mac.local:8443")]
    [InlineData("https://money.example.test:443/", "https://money.example.test")]
    [InlineData("https://money.example.test/", "https://money.example.test")]
    [InlineData("https://[::1]:8443", "https://[::1]:8443")]
    public void Spell_The_Address_As_A_Browser_When_It_Is_Read(string value, string expected) =>
        Assert.Equal(expected, ParseMail(("APP_URL", value)).Mail.Setup?.AppUrl);

    [Fact]
    public void Take_A_Plain_Sender_When_It_Has_No_Name() =>
        Assert.Equal("zz-from@example.test", ParseMail(("MAIL_FROM", "zz-from@example.test")).Mail.Setup?.From);

    private static ServerConfig ParseMail(params (string Name, string? Value)[] changes) =>
        Parse([.. Mail.Select(setting => (setting.Key, setting.Value)), .. changes]);

    private static ServerConfig Parse(params (string Name, string? Value)[] changes)
    {
        var values = new Dictionary<string, string?>(Base, StringComparer.Ordinal);
        foreach (var (name, value) in changes)
        {
            values[name] = value;
        }

        return ServerConfig.Parse(new Settings(values));
    }
}
