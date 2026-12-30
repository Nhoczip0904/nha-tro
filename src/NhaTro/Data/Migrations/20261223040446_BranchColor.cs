using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class BranchColor : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Color",
                table: "branches",
                type: "text",
                nullable: false,
                defaultValue: "cyan");

            // Existing houses, in list order, each take the next colour; after seven it starts again.
            migrationBuilder.Sql("""
                UPDATE branches b SET "Color" = (ARRAY['cyan', 'mint', 'sky', 'lavender', 'pink', 'sand', 'gray'])[(o.n - 1) % 7 + 1]
                FROM (SELECT "Id", row_number() OVER (ORDER BY "Position", "Id") AS n FROM branches) o
                WHERE b."Id" = o."Id";
                ALTER TABLE branches ALTER COLUMN "Color" DROP DEFAULT;
                """);

            migrationBuilder.AddCheckConstraint(
                name: "ck_branches_color",
                table: "branches",
                sql: "\"Color\" IN ('cyan', 'mint', 'sky', 'lavender', 'pink', 'sand', 'gray')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_branches_color",
                table: "branches");

            migrationBuilder.DropColumn(
                name: "Color",
                table: "branches");
        }
    }
}
