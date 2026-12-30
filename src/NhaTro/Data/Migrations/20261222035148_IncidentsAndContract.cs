using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class IncidentsAndContract : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateOnly>(
                name: "ContractFrom",
                table: "rooms",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<DateOnly>(
                name: "ContractTo",
                table: "rooms",
                type: "date",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "incidents",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    RoomId = table.Column<int>(type: "integer", nullable: false),
                    Title = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    ReportedOn = table.Column<DateOnly>(type: "date", nullable: false),
                    FixedOn = table.Column<DateOnly>(type: "date", nullable: true),
                    Cost = table.Column<long>(type: "bigint", nullable: false),
                    ChargeTenant = table.Column<bool>(type: "boolean", nullable: false),
                    InvoiceId = table.Column<int>(type: "integer", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_incidents", x => x.Id);
                    table.CheckConstraint("ck_incidents_cost", "\"Cost\" >= 0");
                    table.ForeignKey(
                        name: "FK_incidents_invoices_InvoiceId",
                        column: x => x.InvoiceId,
                        principalTable: "invoices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_incidents_rooms_RoomId",
                        column: x => x.RoomId,
                        principalTable: "rooms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_rooms_contract",
                table: "rooms",
                sql: "\"ContractTo\" >= \"ContractFrom\"");

            migrationBuilder.CreateIndex(
                name: "IX_incidents_InvoiceId",
                table: "incidents",
                column: "InvoiceId");

            migrationBuilder.CreateIndex(
                name: "IX_incidents_RoomId",
                table: "incidents",
                column: "RoomId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "incidents");

            migrationBuilder.DropCheckConstraint(
                name: "ck_rooms_contract",
                table: "rooms");

            migrationBuilder.DropColumn(
                name: "ContractFrom",
                table: "rooms");

            migrationBuilder.DropColumn(
                name: "ContractTo",
                table: "rooms");
        }
    }
}
