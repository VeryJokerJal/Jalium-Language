"""Independent XLSX interoperability fixtures for ui-sheet.mjs."""
from datetime import date, datetime, time
from io import BytesIO
import sys
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import Workbook, load_workbook
from openpyxl.utils.datetime import MAC_EPOCH

operation = sys.argv[1]
if operation == "verify":
    book = load_workbook(BytesIO(sys.stdin.buffer.read()), data_only=False)
    sheet = book.active
    assert sheet.title == "数据" and sheet.freeze_panes == "A2"
    assert sheet["A2"].data_type == "s"
    assert list(sheet.values) == [
        ("项目", "金额", "在售", "日期"),
        ("=1+1", -2.25, True, date(2024, 2, 29)),
        ("A&<>\n中文", 4.5, False, date(2026, 12, 26)),
    ]
    sys.exit(0)

book = Workbook()
if operation == "mac":
    book.epoch = MAC_EPOCH
sheet = book.active
sheet.append(["项目", "金额", "时间", "起点", "截止"])
sheet.append(["工单 & <甲>", -3.75, time(14, 30), date(2024, 2, 29), datetime(2026, 5, 2, 18, 15)])
sheet.append(["重复", 1800, time(0, 30), date(2025, 3, 1), datetime(2024, 6, 1, 12, 0)])
sheet["B5"] = "重\n复"
sheet["E5"] = "=4+3"
second = book.create_sheet("其他")
second.append(["abc", "重复"])
second.append(["123", None, True])
out = BytesIO()
book.save(out)

if operation == "shared":
    # Excel-style shared rich strings. Validate the modified package
    # with openpyxl before using it as a test fixture.
    source, out = out, BytesIO()
    with ZipFile(source) as original, ZipFile(out, "w", ZIP_DEFLATED) as dest:
        for name in original.namelist():
            data = original.read(name)
            if name == "xl/worksheets/sheet2.xml":
                data = data.replace(b'<c r="A1" t="inlineStr"><is><t>abc</t></is></c>',
                                    b'<c r="A1" t="s"><v>0</v></c>')
            if name == "[Content_Types].xml":
                data = data.replace(b"</Types>", b'<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')
            if name == "xl/_rels/workbook.xml.rels":
                data = data.replace(b"</Relationships>", b'<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml" Id="rId91"/></Relationships>')
            dest.writestr(name, data)
        dest.writestr("xl/sharedStrings.xml", '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1"><si><r><t>一</t></r><r><t>二 &amp; 三</t></r></si></sst>')
    assert load_workbook(out).worksheets[1]["A1"].value == "一二 & 三"
sys.stdout.buffer.write(out.getvalue())
