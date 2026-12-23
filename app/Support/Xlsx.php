<?php
namespace App\Support;

class Xlsx {
    public static function build(string $title, array $cols, array $rows): string {
        $esc = fn($v) => htmlspecialchars((string)$v, ENT_XML1 | ENT_COMPAT, 'UTF-8');
        $cell = function($r,$c,$val) use($esc) {
            $ref = self::colName($c).$r;
            if (is_numeric($val) && $val !== '' && $val !== null && !is_string($val)) {
                return "<c r=\"{$ref}\"><v>{$val}</v></c>";
            }
            $t = $esc($val ?? '');
            return "<c r=\"{$ref}\" t=\"inlineStr\"><is><t>{$t}</t></is></c>";
        };
        $xmlRows = '';
        $rnum = 1;
        $xmlRows .= '<row r="1">'; foreach($cols as $ci=>$c){ $xmlRows .= $cell(1,$ci,$c); } $xmlRows .= '</row>';
        $rnum = 2;
        foreach($rows as $row){ $xmlRows .= "<row r=\"{$rnum}\">"; foreach($cols as $ci=>$c){ $v = is_array($row)?($row[$c] ?? ''):(is_object($row)?($row->$c ?? $row->{$c} ?? ''):''); /* handle array rows */ $v = is_array($row) ? ($row[$c] ?? '') : $v; $xmlRows .= $cell($rnum,$ci,$v); } $xmlRows .= '</row>'; $rnum++; }
        $dim = 'A1:'.self::colName(max(0,count($cols)-1)).max(1,$rnum-1);
        $sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="'.$dim.'"/><sheetData>'.$xmlRows.'</sheetData></worksheet>';
        $workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            .'<sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>';
        $wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
        $contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            .'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            .'<Default Extension="xml" ContentType="application/xml"/>'
            .'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            .'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            .'</Types>';
        $rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';

        $tmp = tempnam(sys_get_temp_dir(), 'xlsx');
        $zip = new \ZipArchive();
        $zip->open($tmp, \ZipArchive::CREATE | \ZipArchive::OVERWRITE);
        $zip->addFromString('[Content_Types].xml', $contentTypes);
        $zip->addFromString('_rels/.rels', $rels);
        $zip->addFromString('xl/workbook.xml', $workbook);
        $zip->addFromString('xl/_rels/workbook.xml.rels', $wbRels);
        $zip->addFromString('xl/worksheets/sheet1.xml', $sheet);
        $zip->close();
        $bin = file_get_contents($tmp); @unlink($tmp); return $bin;
    }
    private static function colName(int $i): string { $s=''; $i++; while($i>0){ $m=($i-1)%26; $s=chr(65+$m).$s; $i=intdiv($i-1,26); } return $s ?: 'A'; }
}
