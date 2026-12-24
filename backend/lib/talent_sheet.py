from io import BytesIO
from zipfile import ZipFile
from fastapi import HTTPException
from openpyxl import Workbook,load_workbook

COLUMNS="full_name mobile current_location email whatsapp education experience skill_category skills previous_experience preferred_location expected_salary availability".split()


def workbook(rows):
    out=BytesIO()
    book=Workbook()
    sheet=book.active
    sheet.title="Talent Bank"
    sheet.freeze_panes="B2"
    sheet.append(COLUMNS)
    for i,row in enumerate(rows,2):
        for j,key in enumerate(COLUMNS,1):
            cell=sheet.cell(i,j,str(row.get(key) or ""))
            cell.data_type="s"
    for c in sheet[1]:
        sheet.column_dimensions[c.column_letter].width=23
    sheet.auto_filter.ref=sheet.dimensions
    book.save(out)
    return out.getvalue()


def read_sheet(raw):
    try:
        with ZipFile(BytesIO(raw)) as z:
            if len(z.infolist())>200 or sum(x.file_size for x in z.infolist())>20000000:
                raise ValueError()
        book=load_workbook(BytesIO(raw),read_only=True,keep_links=False)
        try:
            ws=book.active
            if len(book.worksheets)!=1 or (ws.max_row or 0)>5001 or (ws.max_column or 0)>len(COLUMNS):
                raise ValueError()
            rows=iter(ws.rows)
            keys=[str(cell.value).strip() for cell in next(rows)]
            if "full_name" not in keys or len(keys)!=len(set(keys)) or not set(keys)<=set(COLUMNS):
                raise ValueError()
            result=[]
            for i,row in enumerate(rows,2):
                if i>5001 or any(c.data_type in {"f","e"} for c in row):
                    raise ValueError()
                values={k:str(c.value).strip() for k,c in zip(keys,row) if c.value is not None}
                if any(values.values()):
                    if not values.get("full_name"):
                        raise ValueError()
                    result.append(values)
            return result
        finally:
            book.close()
    except Exception as exc:
        raise HTTPException(422,"Use a single Talent Bank worksheet with the exported headings and up to 5,000 rows. Include full_name and use values only.") from exc
