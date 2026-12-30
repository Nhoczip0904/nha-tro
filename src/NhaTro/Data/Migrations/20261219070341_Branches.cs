using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class Branches : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Order matters on live data: table, the first branch, nullable columns, fill, NOT NULL, indexes, then the old checks.
            migrationBuilder.CreateTable(
                name: "branches",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    Address = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    Position = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_branches", x => x.Id);
                });

            // Names differ by more than case; EF cannot model an expression index, so it is written here.
            migrationBuilder.Sql("CREATE UNIQUE INDEX \"IX_branches_Name_lower\" ON branches (lower(\"Name\"));");

            migrationBuilder.Sql("""
                INSERT INTO branches ("Id", "Name", "Address", "Position") OVERRIDING SYSTEM VALUE VALUES (1, 'Nhà chính', NULL, 0);
                SELECT setval(pg_get_serial_sequence('branches', 'Id'), 1, true);
                """);

            foreach (var table in new[] { "rooms", "fee_items", "settings" })
            {
                migrationBuilder.AddColumn<int>(name: "BranchId", table: table, type: "integer", nullable: true);
                migrationBuilder.Sql($"UPDATE {table} SET \"BranchId\" = 1;");
                migrationBuilder.AlterColumn<int>(name: "BranchId", table: table, type: "integer", nullable: false,
                    oldClrType: typeof(int), oldType: "integer", oldNullable: true);
            }

            migrationBuilder.DropIndex(name: "IX_rooms_Name", table: "rooms");
            migrationBuilder.DropIndex(name: "IX_fee_items_Name", table: "fee_items");
            migrationBuilder.CreateIndex(name: "IX_rooms_BranchId_Name", table: "rooms", columns: new[] { "BranchId", "Name" }, unique: true);
            migrationBuilder.CreateIndex(name: "IX_fee_items_BranchId_Name", table: "fee_items", columns: new[] { "BranchId", "Name" }, unique: true);
            migrationBuilder.CreateIndex(name: "IX_settings_BranchId", table: "settings", column: "BranchId", unique: true);

            migrationBuilder.AddForeignKey(name: "FK_rooms_branches_BranchId", table: "rooms", column: "BranchId",
                principalTable: "branches", principalColumn: "Id", onDelete: ReferentialAction.Restrict);
            migrationBuilder.AddForeignKey(name: "FK_fee_items_branches_BranchId", table: "fee_items", column: "BranchId",
                principalTable: "branches", principalColumn: "Id", onDelete: ReferentialAction.Restrict);
            migrationBuilder.AddForeignKey(name: "FK_settings_branches_BranchId", table: "settings", column: "BranchId",
                principalTable: "branches", principalColumn: "Id", onDelete: ReferentialAction.Cascade);

            // Settings has one row per branch now; the bank check (ck_settings_bank) stays as it is.
            migrationBuilder.DropCheckConstraint(name: "ck_settings_valid", table: "settings");
            migrationBuilder.AddCheckConstraint(name: "ck_settings_valid", table: "settings",
                sql: "\"ElectricPrice\" >= 0 AND \"WaterPrice\" >= 0");
            // The row's own Id is its branch: the code looks settings up by either.
            migrationBuilder.AddCheckConstraint(name: "ck_settings_branch", table: "settings", sql: "\"Id\" = \"BranchId\"");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    IF (SELECT count(*) FROM branches) > 1 THEN
                        RAISE EXCEPTION 'Không thể hạ cấp khi có nhiều chi nhánh';
                    END IF;
                END $$;
                """);

            migrationBuilder.DropCheckConstraint(name: "ck_settings_branch", table: "settings");
            migrationBuilder.DropForeignKey(name: "FK_rooms_branches_BranchId", table: "rooms");
            migrationBuilder.DropForeignKey(name: "FK_fee_items_branches_BranchId", table: "fee_items");
            migrationBuilder.DropForeignKey(name: "FK_settings_branches_BranchId", table: "settings");
            migrationBuilder.DropIndex(name: "IX_rooms_BranchId_Name", table: "rooms");
            migrationBuilder.DropIndex(name: "IX_fee_items_BranchId_Name", table: "fee_items");
            migrationBuilder.DropIndex(name: "IX_settings_BranchId", table: "settings");
            migrationBuilder.DropColumn(name: "BranchId", table: "rooms");
            migrationBuilder.DropColumn(name: "BranchId", table: "fee_items");
            migrationBuilder.DropColumn(name: "BranchId", table: "settings");
            migrationBuilder.DropTable(name: "branches");

            // The one remaining settings row goes back to Id = 1.
            migrationBuilder.Sql("UPDATE settings SET \"Id\" = 1;");
            migrationBuilder.DropCheckConstraint(name: "ck_settings_valid", table: "settings");
            migrationBuilder.AddCheckConstraint(name: "ck_settings_valid", table: "settings",
                sql: "\"Id\" = 1 AND \"ElectricPrice\" >= 0 AND \"WaterPrice\" >= 0");
            migrationBuilder.CreateIndex(name: "IX_rooms_Name", table: "rooms", column: "Name", unique: true);
            migrationBuilder.CreateIndex(name: "IX_fee_items_Name", table: "fee_items", column: "Name", unique: true);
        }
    }
}
