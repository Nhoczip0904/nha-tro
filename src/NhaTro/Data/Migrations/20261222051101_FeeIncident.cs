using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class FeeIncident : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "IncidentId",
                table: "invoice_fees",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "IncidentId",
                table: "invoice_fees");
        }
    }
}
