// The one shape the AI web accepts for an HD depot code. HD stores the code as free text of up to 30 characters
// (hydromart-digital CreateDepotDto: @IsString, @MaxLength(30)), and live codes hold spaces: on 8 Dec 2026, 5 of 22
// active depots ("BKS-Puri Gading", "BGR-Bojong Kulur", ...) were refused by the upload, missing from the Wilayah
// picker and unable to carry their own assumptions. Letters, digits, _ and -, with spaces inside but not at either
// end. The CHECK constraints in prisma/migrations/20261221100000_area_depot_code_spaces hold the same in SQL.
export const DEPOT_CODE = '[A-Za-z0-9](?:[A-Za-z0-9 _-]{0,28}[A-Za-z0-9_-])?';
