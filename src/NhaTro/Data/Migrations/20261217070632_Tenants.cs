using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class Tenants : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "tenants",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Phone = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    IdNumber = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: true),
                    RoomId = table.Column<int>(type: "integer", nullable: true),
                    IsMain = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_tenants", x => x.Id);
                    table.CheckConstraint("ck_tenants_main_has_room", "NOT \"IsMain\" OR \"RoomId\" IS NOT NULL");
                    table.ForeignKey(
                        name: "FK_tenants_rooms_RoomId",
                        column: x => x.RoomId,
                        principalTable: "rooms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_tenants_IdNumber",
                table: "tenants",
                column: "IdNumber",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_tenants_RoomId",
                table: "tenants",
                column: "RoomId");

            migrationBuilder.CreateIndex(
                name: "IX_tenants_RoomId_main",
                table: "tenants",
                column: "RoomId",
                unique: true,
                filter: "\"IsMain\"");

            // Keep every name and phone: the person on the room becomes its main tenant; a phone without a name is kept unassigned.
            migrationBuilder.Sql("""
                INSERT INTO tenants ("Name", "Phone", "RoomId", "IsMain")
                SELECT "TenantName", "Phone", "Id", true FROM rooms WHERE "TenantName" IS NOT NULL ORDER BY "Id";
                INSERT INTO tenants ("Name", "Phone", "RoomId", "IsMain")
                SELECT 'Không rõ tên (phòng ' || "Name" || ')', "Phone", NULL, false FROM rooms
                WHERE "TenantName" IS NULL AND "Phone" IS NOT NULL ORDER BY "Id";
                """);

            migrationBuilder.DropColumn(
                name: "Phone",
                table: "rooms");

            migrationBuilder.DropColumn(
                name: "TenantName",
                table: "rooms");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Phone",
                table: "rooms",
                type: "character varying(20)",
                maxLength: 20,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "TenantName",
                table: "rooms",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.Sql("""
                UPDATE rooms SET "TenantName" = t."Name", "Phone" = t."Phone"
                FROM tenants t WHERE t."RoomId" = rooms."Id" AND t."IsMain";
                """);

            migrationBuilder.DropTable(
                name: "tenants");
        }
    }
}
