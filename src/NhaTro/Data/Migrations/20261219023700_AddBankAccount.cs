using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddBankAccount : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "AccountName",
                table: "settings",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "AccountNo",
                table: "settings",
                type: "character varying(19)",
                maxLength: 19,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "BankBin",
                table: "settings",
                type: "character varying(6)",
                maxLength: 6,
                nullable: true);

            migrationBuilder.UpdateData(
                table: "settings",
                keyColumn: "Id",
                keyValue: 1,
                columns: new[] { "AccountName", "AccountNo", "BankBin" },
                values: new object[] { null, null, null });

            migrationBuilder.AddCheckConstraint(
                name: "ck_settings_bank",
                table: "settings",
                sql: "(\"BankBin\" IS NULL) = (\"AccountNo\" IS NULL) AND (\"AccountName\" IS NULL OR \"BankBin\" IS NOT NULL)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_settings_bank",
                table: "settings");

            migrationBuilder.DropColumn(
                name: "AccountName",
                table: "settings");

            migrationBuilder.DropColumn(
                name: "AccountNo",
                table: "settings");

            migrationBuilder.DropColumn(
                name: "BankBin",
                table: "settings");
        }
    }
}
