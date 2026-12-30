using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class Stays : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "stays",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    RoomId = table.Column<int>(type: "integer", nullable: false),
                    TenantId = table.Column<int>(type: "integer", nullable: true),
                    TenantName = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    MovedIn = table.Column<DateOnly>(type: "date", nullable: true),
                    MovedOut = table.Column<DateOnly>(type: "date", nullable: true),
                    IsOpen = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_stays", x => x.Id);
                    table.CheckConstraint("ck_stays_dates", "\"MovedOut\" >= \"MovedIn\"");
                    table.CheckConstraint("ck_stays_open", "NOT \"IsOpen\" OR (\"MovedOut\" IS NULL AND \"TenantId\" IS NOT NULL)");
                    table.ForeignKey(
                        name: "FK_stays_rooms_RoomId",
                        column: x => x.RoomId,
                        principalTable: "rooms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_stays_tenants_TenantId",
                        column: x => x.TenantId,
                        principalTable: "tenants",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateIndex(
                name: "IX_stays_RoomId",
                table: "stays",
                column: "RoomId");

            migrationBuilder.CreateIndex(
                name: "IX_stays_TenantId",
                table: "stays",
                column: "TenantId");

            migrationBuilder.CreateIndex(
                name: "IX_stays_TenantId_open",
                table: "stays",
                column: "TenantId",
                unique: true,
                filter: "\"IsOpen\"");

            // Everyone already in a room is still there; the date they moved in is not known.
            migrationBuilder.Sql("""
                INSERT INTO stays ("RoomId", "TenantId", "TenantName", "MovedIn", "MovedOut", "IsOpen")
                SELECT "RoomId", "Id", "Name", NULL, NULL, true FROM tenants WHERE "RoomId" IS NOT NULL ORDER BY "Id";
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "stays");
        }
    }
}
