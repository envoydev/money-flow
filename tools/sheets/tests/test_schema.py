import sqlite3
import unittest

from tools.sheets.tests import fixtures


class SchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = fixtures.open_schema_database()
        fixtures.seed_schema_rows(self.db)

    def tearDown(self):
        self.db.close()

    def test_loads_the_schema_with_every_table_strict(self):
        tables = self.db.execute("SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%'").fetchall()

        self.assertTrue(tables)
        self.assertEqual([name for name, strict in tables if not strict], [])
        self.assertNotIn("app_meta", [name for name, _ in tables])

    def test_rejects_a_record_pointing_at_another_users_category(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(fixtures.RECORD_SQL, (2, 1, 100, 10))

    def test_rejects_a_record_tagged_with_another_users_tag(self):
        self.db.execute(fixtures.RECORD_SQL, (2, 1, 100, 20))
        record = self.db.execute("SELECT id FROM records").fetchone()[0]

        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO record_tags (user_id, record_id, tag_id) VALUES (2, ?, 100)", (record,))

    def test_rejects_a_second_record_from_the_same_source_cell(self):
        self.db.execute(fixtures.RECORD_SQL, (1, 1, 100, 10))

        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(fixtures.RECORD_SQL, (1, 1, 250, 10))

    def test_rejects_a_balance_from_a_record_source_cell(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO balances (user_id, source_cell_id, period_start, period_end, kind, amount_minor, currency) "
                            "VALUES (1, 1, '2020-01-05', '2020-02-04', 'pot', 100, 'UAH')")

    def test_accepts_a_balance_from_a_balance_source_cell(self):
        self.db.execute("INSERT INTO balances (user_id, source_cell_id, period_start, period_end, kind, amount_minor, currency) "
                        "VALUES (1, 2, '2020-01-05', '2020-02-04', 'pot', 100, 'UAH')")

        self.assertEqual(self.db.execute("SELECT count(*) FROM balances").fetchone()[0], 1)

    def test_rejects_a_real_amount(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(fixtures.RECORD_SQL, (1, 1, 12.5, 10))

    def test_accepts_a_valid_record_with_its_category_and_tag(self):
        self.db.execute(fixtures.RECORD_SQL, (1, 1, 1250, 10))
        record = self.db.execute("SELECT id FROM records").fetchone()[0]
        self.db.execute("INSERT INTO record_tags (user_id, record_id, tag_id) VALUES (1, ?, 100)", (record,))

        self.assertEqual(self.db.execute("SELECT count(*) FROM records JOIN record_tags ON record_tags.record_id = records.id").fetchone()[0], 1)

    def test_rejects_a_malformed_date(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(fixtures.RECORD_SQL.replace("NULL, '2020-01-05'", "'5/1/2020', '2020-01-05'"), (1, 1, 100, 10))

    def test_runs_the_connection_open_sequence_with_wal_on_a_file(self):
        path = fixtures.temp_dir(self) / "money.sqlite"
        connection = fixtures.open_schema_database(str(path))
        try:
            self.assertEqual(connection.execute("PRAGMA journal_mode = WAL").fetchone()[0], "wal")
            self.assertEqual(connection.execute("PRAGMA foreign_keys").fetchone()[0], 1)
        finally:
            connection.close()


if __name__ == "__main__":
    unittest.main()
