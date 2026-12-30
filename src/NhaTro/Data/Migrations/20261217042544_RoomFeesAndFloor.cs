using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class RoomFeesAndFloor : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_settings_valid",
                table: "settings");

            migrationBuilder.DropCheckConstraint(
                name: "ck_rooms_non_negative",
                table: "rooms");

            migrationBuilder.AddColumn<int>(
                name: "Floor",
                table: "rooms",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateTable(
                name: "fee_items",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Amount = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_fee_items", x => x.Id);
                    table.CheckConstraint("ck_fee_items_amount", "\"Amount\" > 0");
                });

            migrationBuilder.CreateTable(
                name: "room_fees",
                columns: table => new
                {
                    RoomId = table.Column<int>(type: "integer", nullable: false),
                    FeeItemId = table.Column<int>(type: "integer", nullable: false),
                    Amount = table.Column<long>(type: "bigint", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_room_fees", x => new { x.RoomId, x.FeeItemId });
                    table.CheckConstraint("ck_room_fees_amount", "\"Amount\" > 0");
                    table.ForeignKey(
                        name: "FK_room_fees_fee_items_FeeItemId",
                        column: x => x.FeeItemId,
                        principalTable: "fee_items",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_room_fees_rooms_RoomId",
                        column: x => x.RoomId,
                        principalTable: "rooms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_settings_valid",
                table: "settings",
                sql: "\"Id\" = 1 AND \"ElectricPrice\" >= 0 AND \"WaterPrice\" >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_rooms_non_negative",
                table: "rooms",
                sql: "\"MonthlyRent\" >= 0 AND \"InitialElectric\" >= 0 AND \"InitialWater\" >= 0 AND \"Floor\" BETWEEN 0 AND 20");

            migrationBuilder.CreateIndex(
                name: "IX_fee_items_Name",
                table: "fee_items",
                column: "Name",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_room_fees_FeeItemId",
                table: "room_fees",
                column: "FeeItemId");

            // "P203" is floor 2 and "P1203" floor 12; any other name starts on the ground floor.
            migrationBuilder.Sql("""
                UPDATE rooms SET "Floor" = substring("Name" from '(?:^|\D)(\d{1,2})\d{2}$')::int
                WHERE substring("Name" from '(?:^|\D)(\d{1,2})\d{2}$')::int <= 20;
                """);

            // The single service fee becomes the first monthly fee, on for every room; invoices keep theirs as a line.
            migrationBuilder.Sql("""
                INSERT INTO fee_items ("Name", "Amount") SELECT 'Phí dịch vụ', "ServiceFee" FROM settings WHERE "ServiceFee" > 0;
                INSERT INTO room_fees ("RoomId", "FeeItemId") SELECT r."Id", f."Id" FROM rooms r CROSS JOIN fee_items f;
                INSERT INTO invoice_fees ("InvoiceId", "Name", "Amount") SELECT "Id", 'Phí dịch vụ', "ServiceFee" FROM invoices WHERE "ServiceFee" > 0;
                """);

            migrationBuilder.DropColumn(
                name: "ServiceFee",
                table: "settings");

            migrationBuilder.DropColumn(
                name: "ServiceFee",
                table: "invoices");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "room_fees");

            migrationBuilder.DropTable(
                name: "fee_items");

            migrationBuilder.DropCheckConstraint(
                name: "ck_settings_valid",
                table: "settings");

            migrationBuilder.DropCheckConstraint(
                name: "ck_rooms_non_negative",
                table: "rooms");

            migrationBuilder.DropColumn(
                name: "Floor",
                table: "rooms");

            migrationBuilder.AddColumn<long>(
                name: "ServiceFee",
                table: "settings",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.AddColumn<long>(
                name: "ServiceFee",
                table: "invoices",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.UpdateData(
                table: "settings",
                keyColumn: "Id",
                keyValue: 1,
                column: "ServiceFee",
                value: 0L);

            migrationBuilder.AddCheckConstraint(
                name: "ck_settings_valid",
                table: "settings",
                sql: "\"Id\" = 1 AND \"ElectricPrice\" >= 0 AND \"WaterPrice\" >= 0 AND \"ServiceFee\" >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_rooms_non_negative",
                table: "rooms",
                sql: "\"MonthlyRent\" >= 0 AND \"InitialElectric\" >= 0 AND \"InitialWater\" >= 0");
        }
    }
}
