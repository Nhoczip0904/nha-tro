using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class MailCodes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "mail_codes",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    UserId = table.Column<int>(type: "integer", nullable: false),
                    Purpose = table.Column<string>(type: "character varying(7)", maxLength: 7, nullable: false),
                    Email = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: false),
                    Hash = table.Column<string>(type: "text", nullable: false),
                    ExpiresAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    Wrong = table.Column<int>(type: "integer", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_mail_codes", x => x.Id);
                    table.CheckConstraint("ck_mail_codes_purpose", "\"Purpose\" IN ('confirm', 'reset', 'email')");
                    table.ForeignKey(
                        name: "FK_mail_codes_users_UserId",
                        column: x => x.UserId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "mail_log",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Email = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: false),
                    SentAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_mail_log", x => x.Id);
                });

            // EF cannot model an expression index: two names must differ by more than case.
            migrationBuilder.Sql("CREATE UNIQUE INDEX \"IX_users_Username_lower\" ON users (lower(\"Username\"));");

            migrationBuilder.CreateIndex(
                name: "IX_tenants_OwnerId",
                table: "tenants",
                column: "OwnerId");

            migrationBuilder.CreateIndex(
                name: "IX_mail_codes_UserId_Purpose",
                table: "mail_codes",
                columns: new[] { "UserId", "Purpose" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_mail_log_Email_SentAt",
                table: "mail_log",
                columns: new[] { "Email", "SentAt" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "mail_codes");

            migrationBuilder.DropTable(
                name: "mail_log");

            migrationBuilder.DropIndex(
                name: "IX_users_Username_lower",
                table: "users");

            migrationBuilder.DropIndex(
                name: "IX_tenants_OwnerId",
                table: "tenants");
        }
    }
}
