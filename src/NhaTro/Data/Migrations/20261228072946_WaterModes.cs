using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class WaterModes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "WaterMode",
                table: "settings",
                type: "character varying(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "meter");

            migrationBuilder.AddColumn<string>(
                name: "WaterMode",
                table: "rooms",
                type: "character varying(10)",
                maxLength: 10,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "WaterPrice",
                table: "rooms",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "WaterStart",
                table: "rooms",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "WaterFixed",
                table: "invoices",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.AddColumn<string>(
                name: "WaterMode",
                table: "invoices",
                type: "character varying(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "meter");

            migrationBuilder.AddColumn<int>(
                name: "WaterPeople",
                table: "invoices",
                type: "integer",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_settings_water",
                table: "settings",
                sql: "\"WaterMode\" IN ('meter', 'person', 'room', 'none') AND (\"WaterMode\" <> 'none' OR \"WaterPrice\" = 0)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_rooms_water",
                table: "rooms",
                sql: "(\"WaterMode\" IS NULL) = (\"WaterPrice\" IS NULL) AND \"WaterMode\" IN ('meter', 'person', 'room', 'none') AND \"WaterPrice\" >= 0 AND (\"WaterMode\" <> 'none' OR \"WaterPrice\" = 0) AND \"WaterStart\" >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_invoices_water",
                table: "invoices",
                sql: "\"WaterMode\" IN ('meter', 'person', 'room', 'none') AND (\"WaterPeople\" IS NOT NULL) = (\"WaterMode\" = 'person') AND \"WaterPeople\" BETWEEN 1 AND 99 AND \"WaterFixed\" >= 0 AND CASE WHEN \"WaterMode\" = 'meter' THEN \"WaterFixed\" = 0 ELSE \"NewWater\" = \"OldWater\" END");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_settings_water",
                table: "settings");

            migrationBuilder.DropCheckConstraint(
                name: "ck_rooms_water",
                table: "rooms");

            migrationBuilder.DropCheckConstraint(
                name: "ck_invoices_water",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "WaterMode",
                table: "settings");

            migrationBuilder.DropColumn(
                name: "WaterMode",
                table: "rooms");

            migrationBuilder.DropColumn(
                name: "WaterPrice",
                table: "rooms");

            migrationBuilder.DropColumn(
                name: "WaterStart",
                table: "rooms");

            migrationBuilder.DropColumn(
                name: "WaterFixed",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "WaterMode",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "WaterPeople",
                table: "invoices");
        }
    }
}
