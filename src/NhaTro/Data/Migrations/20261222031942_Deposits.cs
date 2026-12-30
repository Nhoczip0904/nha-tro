using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class Deposits : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "deposits",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    RoomId = table.Column<int>(type: "integer", nullable: false),
                    TenantId = table.Column<int>(type: "integer", nullable: true),
                    TenantName = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Amount = table.Column<long>(type: "bigint", nullable: false),
                    ReceivedOn = table.Column<DateOnly>(type: "date", nullable: false),
                    SettledOn = table.Column<DateOnly>(type: "date", nullable: true),
                    DebtPart = table.Column<long>(type: "bigint", nullable: false),
                    DamagePart = table.Column<long>(type: "bigint", nullable: false),
                    DamageNote = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    Refunded = table.Column<long>(type: "bigint", nullable: false),
                    BatchId = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_deposits", x => x.Id);
                    table.CheckConstraint("ck_deposits_amounts", "\"Amount\" > 0 AND \"DebtPart\" >= 0 AND \"DamagePart\" >= 0 AND \"Refunded\" >= 0");
                    table.CheckConstraint("ck_deposits_settled", "\"SettledOn\" IS NULL OR \"SettledOn\" >= \"ReceivedOn\" AND \"DebtPart\" + \"DamagePart\" + \"Refunded\" = \"Amount\"");
                    table.ForeignKey(
                        name: "FK_deposits_rooms_RoomId",
                        column: x => x.RoomId,
                        principalTable: "rooms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_deposits_tenants_TenantId",
                        column: x => x.TenantId,
                        principalTable: "tenants",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateIndex(
                name: "IX_deposits_RoomId",
                table: "deposits",
                column: "RoomId");

            migrationBuilder.CreateIndex(
                name: "IX_deposits_RoomId_open",
                table: "deposits",
                column: "RoomId",
                unique: true,
                filter: "\"SettledOn\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_deposits_TenantId",
                table: "deposits",
                column: "TenantId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "deposits");
        }
    }
}
