INSERT INTO currencies (code, exponent)
VALUES ('UAH', 2), ('USD', 2), ('EUR', 2)
ON CONFLICT (code) DO NOTHING;
