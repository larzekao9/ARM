"""Genera las imágenes FICTICIAS para probar el agente con la ferretería de prueba.

- qr-pago-prueba.png: un QR que se puede escanear, pero que solo dice «PRUEBA - NO PAGAR».
- fotos-prueba/<CODIGO>.png: tarjetas de producto marcadas «FOTO DE PRUEBA».

Ningún dato es real. Uso (desde la raíz del repo):
    uv run --with segno --with pillow python scripts/fixtures/generar_imagenes_prueba.py
    # QR de otro negocio: ... generar_imagenes_prueba.py qr "<titular>" <archivo.png>
"""

import sys

from pathlib import Path

import segno
from PIL import Image, ImageDraw, ImageFont

AQUI = Path(__file__).parent
FUENTE = "/System/Library/Fonts/Supplemental/Arial.ttf"
FUENTE_NEGRITA = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"

TITULAR = "Ferretería El Tornillo Feliz S.R.L."
CUENTA = "000-0000000-0-00"

# Uno o dos productos por categoría del negocio «ferreteria-prueba».
FOTOS = {
    "BI-001": ("Bisagra de acero 3\" (par)", "bisagras", (229, 231, 235)),
    "CE-002": ("Candado de acero 50 mm", "cerraduras", (254, 243, 199)),
    "HE-003": ("Taladro percutor 13 mm 650W", "herramientas eléctricas", (219, 234, 254)),
    "HE-004": ("Amoladora angular 4 1/2\" 850W", "herramientas eléctricas", (219, 234, 254)),
    "PI-001": ("Pintura látex interior blanco mate 4 L", "pinturas", (252, 231, 243)),
    "PL-001": ("Llave de paso de bola 1/2\"", "plomería", (209, 250, 229)),
    "PL-005": ("Cinta teflón 3/4\" x 10 m", "plomería", (209, 250, 229)),
    "TO-001": ("Tornillo drywall 6x1\" punta fina (caja 100 u.)", "tornillería", (237, 233, 254)),
}


def fuente(tam: int, negrita: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FUENTE_NEGRITA if negrita else FUENTE, tam)


def centrado(d: ImageDraw.ImageDraw, ancho: int, y: int, texto: str, f, color) -> int:
    caja = d.textbbox((0, 0), texto, font=f)
    d.text(((ancho - (caja[2] - caja[0])) / 2, y), texto, font=f, fill=color)
    return y + (caja[3] - caja[1]) + 14


def partir(d: ImageDraw.ImageDraw, texto: str, f, max_ancho: int) -> list[str]:
    lineas, actual = [], ""
    for palabra in texto.split():
        prueba = f"{actual} {palabra}".strip()
        if d.textbbox((0, 0), prueba, font=f)[2] <= max_ancho:
            actual = prueba
        else:
            lineas.append(actual)
            actual = palabra
    return [*lineas, actual] if actual else lineas


def qr_de_prueba(titular: str = TITULAR, salida: str = "qr-pago-prueba.png") -> None:
    contenido = f"PRUEBA - NO PAGAR | {titular} | Cuenta {CUENTA} | Datos ficticios"
    qr = segno.make(contenido, error="m")
    ruta_qr = AQUI / "_qr_tmp.png"
    qr.save(ruta_qr, scale=12, border=2)
    codigo = Image.open(ruta_qr).convert("RGB")
    ruta_qr.unlink()

    ancho = 760
    lienzo = Image.new("RGB", (ancho, codigo.height + 330), "white")
    d = ImageDraw.Draw(lienzo)
    y = centrado(d, ancho, 30, "QR DE PRUEBA", fuente(48, True), (185, 28, 28))
    y = centrado(d, ancho, y, "NO PAGAR · datos ficticios", fuente(26), (127, 29, 29))
    lienzo.paste(codigo, ((ancho - codigo.width) // 2, y + 6))
    y += codigo.height + 24
    y = centrado(d, ancho, y, titular, fuente(26, True), (31, 41, 55))
    centrado(d, ancho, y, f"Cuenta N.º {CUENTA}", fuente(24), (75, 85, 99))
    lienzo.save(AQUI / salida, optimize=True)


def foto_de_prueba(codigo: str, nombre: str, categoria: str, fondo: tuple[int, int, int]) -> None:
    lado = 800
    img = Image.new("RGB", (lado, lado), fondo)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((60, 60, lado - 60, lado - 60), radius=36, outline=(255, 255, 255), width=10)
    y = 230
    for linea in partir(d, nombre, fuente(52, True), lado - 180):
        y = centrado(d, lado, y, linea, fuente(52, True), (31, 41, 55))
    y = centrado(d, lado, y + 20, categoria.capitalize(), fuente(32), (75, 85, 99))
    centrado(d, lado, y + 10, codigo, fuente(30), (107, 114, 128))
    d.rectangle((0, lado - 120, lado, lado - 60), fill=(31, 41, 55))
    centrado(d, lado, lado - 112, "FOTO DE PRUEBA", fuente(36, True), (255, 255, 255))
    (AQUI / "fotos-prueba").mkdir(exist_ok=True)
    img.save(AQUI / "fotos-prueba" / f"{codigo}.png", optimize=True)


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "qr":
        qr_de_prueba(sys.argv[2], sys.argv[3])
        print(f"Listo: {sys.argv[3]}")
        raise SystemExit(0)
    qr_de_prueba()
    for cod, (nom, cat, color) in FOTOS.items():
        foto_de_prueba(cod, nom, cat, color)
    print(f"Listo: qr-pago-prueba.png y {len(FOTOS)} fotos en {AQUI / 'fotos-prueba'}")
