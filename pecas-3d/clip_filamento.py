"""Gera a peça (barra com 4 meias-luas, 2 trapézios, dois anéis em C e pontas).

Uso: blender -b -P clip_filamento.py
Unidades: 1 unidade Blender = 1 mm.
Medidas conferidas com as fotos da peça no paquímetro (108,7 mm de ponta a ponta).
Origem no centro da peça; X = comprimento, Y = altura da barra, Z = espessura.
"""
import math
import os

import bmesh
import bpy

OUT_DIR = os.path.dirname(os.path.abspath(__file__))

# ---------------- medidas (mm) ----------------
LARGURA_TOTAL = 107.5          # ponta a ponta
T_BARRA = 5.0                  # espessura da barra/pontas (eixo Z)
H_ANEL = 5.0                   # altura dos anéis em C (eixo Z) — peça toda com 5 mm
BARRA_Y0, BARRA_Y1 = -8.0, 8.0  # barra com 16 mm de altura

# 4 meias-luas na borda de cima, 5 mm de distância entre elas
RECORTE_R = 5.0                # Ø10
RECORTE_PROF = 6.0             # profundidade
RECORTE_GAP = 5.0
RECORTE_X = [(i - 1.5) * (2 * RECORTE_R + RECORTE_GAP) for i in range(4)]

# 2 trapézios (recortes) na borda de baixo, 4 mm de distância entre eles
TRAP_GAP = 4.0
TRAP_LARG_BORDA = 19.0         # base maior (na borda)
TRAP_LARG_FUNDO = 15.8         # base menor (no fundo)
TRAP_PROF = 4.6
# base menor do trapézio até o fundo da meia-lua: 16 - 4.6 - 6.0 = 5.4 mm

# Anéis em C (o anel fica mais alto que a barra, como na foto)
ANEL_X = LARGURA_TOTAL / 2 - 15.2   # centro do anel a 15,2 mm da ponta
ANEL_Y = BARRA_Y1 - 1.8              # centro 1,8 mm abaixo do topo da barra
ANEL_R_EXT = 6.0                     # Ø12 por fora
ANEL_R_INT = 5.9 / 2                 # furo Ø5,9
# Abertura do C em V, virada para baixo: estreita junto ao furo, larga por fora
FENDA_DENTRO = 2.5                   # largura na borda do furo
FENDA_FORA = 5.0                     # largura na borda de fora do anel

# Diagonal entre o trapézio e o anel
DIAG_PE = 2.0       # trecho reto no fundo depois do trapézio, antes de subir
PESCOCO = 6.6       # altura da ligação entre o corpo e o anel (na borda do anel)

# Chanfro nos cantos das meias-luas e dos trapézios
CHANFRO = 0.8

# Ponta: base reta embaixo, topo inclinado
PONTA_Y_BAIXO = 0.9
PONTA_Y_ALTO = 6.4   # junto ao anel
PONTA_FIM = 1.4      # altura na extremidade


def limpar():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    s = bpy.context.scene
    s.unit_settings.system = "METRIC"
    s.unit_settings.scale_length = 0.001
    s.unit_settings.length_unit = "MILLIMETERS"


def prisma(nome, pontos, z0, z1):
    """Extruda um polígono 2D (XY) entre z0 e z1."""
    bm = bmesh.new()
    base = [bm.verts.new((x, y, z0)) for x, y in pontos]
    topo = [bm.verts.new((x, y, z1)) for x, y in pontos]
    bm.faces.new(list(reversed(base)))
    bm.faces.new(topo)
    n = len(pontos)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((base[i], base[j], topo[j], topo[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(nome)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(nome, me)
    bpy.context.collection.objects.link(ob)
    return ob


def circulo(cx, cy, r, seg=64):
    return [(cx + r * math.cos(2 * math.pi * i / seg),
             cy + r * math.sin(2 * math.pi * i / seg)) for i in range(seg)]


def espelhar(pts, lado):
    pts = [(lado * x, y) for x, y in pts]
    return pts if lado > 0 else list(reversed(pts))


def booleano(alvo, ferramenta, op):
    m = alvo.modifiers.new(name=op, type="BOOLEAN")
    m.operation = op
    m.object = ferramenta
    m.solver = "EXACT"
    bpy.context.view_layer.objects.active = alvo
    bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.data.objects.remove(ferramenta, do_unlink=True)


def cantos_chanfro():
    """Cantos (x, y) do contorno que recebem chanfro."""
    pts = []
    for x in RECORTE_X:  # bordas de cima das meias-luas
        pts += [(x - RECORTE_R, BARRA_Y1), (x + RECORTE_R, BARRA_Y1)]
    for lado in (-1, 1):  # trapézios: cantos na borda e no fundo
        xc = lado * (TRAP_GAP + TRAP_LARG_BORDA) / 2
        a, b = TRAP_LARG_BORDA / 2, TRAP_LARG_FUNDO / 2
        pts += [(xc - a, BARRA_Y0), (xc + a, BARRA_Y0),
                (xc - b, BARRA_Y0 + TRAP_PROF), (xc + b, BARRA_Y0 + TRAP_PROF)]
    return pts


def chanfrar(ob):
    """Chanfra as arestas verticais (eixo Z) nos cantos do contorno."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    alvos = cantos_chanfro()
    arestas = []
    for e in bm.edges:
        a, b = e.verts
        if abs(a.co.x - b.co.x) > 1e-3 or abs(a.co.y - b.co.y) > 1e-3:
            continue  # não é vertical
        if any(abs(a.co.x - x) < 1e-3 and abs(a.co.y - y) < 1e-3 for x, y in alvos):
            arestas.append(e)
    print(f"CHANFROS: {len(arestas)} arestas")
    bmesh.ops.bevel(bm, geom=arestas, offset=CHANFRO, segments=1, affect="EDGES",
                    profile=0.5)
    bm.to_mesh(ob.data)
    bm.free()


def main():
    limpar()
    hz = T_BARRA / 2

    # Barra central (vai até o centro dos anéis)
    barra = prisma("Peca", [(-ANEL_X, BARRA_Y0), (ANEL_X, BARRA_Y0),
                            (ANEL_X, BARRA_Y1), (-ANEL_X, BARRA_Y1)], -hz, hz)

    # 4 meias-luas na borda de cima
    for x in RECORTE_X:
        cy = BARRA_Y1 - RECORTE_PROF + RECORTE_R
        rec = prisma("rec", circulo(x, cy, RECORTE_R), -5, 5)
        boca = prisma("boca", [(x - RECORTE_R, cy), (x + RECORTE_R, cy),
                               (x + RECORTE_R, BARRA_Y1 + 1), (x - RECORTE_R, BARRA_Y1 + 1)],
                      -5, 5)
        booleano(rec, boca, "UNION")
        booleano(barra, rec, "DIFFERENCE")

    # 2 trapézios recortados na borda de baixo
    for lado in (-1, 1):
        xc = lado * (TRAP_GAP + TRAP_LARG_BORDA) / 2
        a, b = TRAP_LARG_BORDA / 2, TRAP_LARG_FUNDO / 2
        trap = prisma("trap", [(xc - a, BARRA_Y0 - 1), (xc + a, BARRA_Y0 - 1),
                               (xc + a, BARRA_Y0), (xc + b, BARRA_Y0 + TRAP_PROF),
                               (xc - b, BARRA_Y0 + TRAP_PROF), (xc - a, BARRA_Y0)], -5, 5)
        booleano(barra, trap, "DIFFERENCE")

    # Diagonal: sai do fundo, logo depois do trapézio, e sobe até o anel
    px = TRAP_GAP / 2 + TRAP_LARG_BORDA + DIAG_PE
    py = BARRA_Y0
    # a diagonal passa PESCOCO mm abaixo do topo da barra, na borda de dentro do anel
    qx, qy = ANEL_X - ANEL_R_EXT, BARRA_Y1 - PESCOCO
    ang = math.atan2(qy - py, qx - px)
    print(f"DIAGONAL: {math.degrees(ang):.1f} graus")
    ux, uy = math.cos(ang), math.sin(ang)
    for lado in (-1, 1):
        pts = [(px, py - 10), (px + 40, py - 10), (px + 40 * ux, py + 40 * uy), (px, py)]
        booleano(barra, prisma("diag", espelhar(pts, lado), -5, 5), "DIFFERENCE")

    for lado in (-1, 1):
        cx = lado * ANEL_X
        anel = prisma("anel", circulo(cx, ANEL_Y, ANEL_R_EXT), -H_ANEL / 2, H_ANEL / 2)
        booleano(barra, anel, "UNION")

        # Ponta: base reta embaixo, topo inclinado
        x0 = ANEL_X + ANEL_R_EXT - 1.0
        x1 = LARGURA_TOTAL / 2
        pts = [(x0, PONTA_Y_BAIXO), (x1, PONTA_Y_BAIXO),
               (x1, PONTA_Y_BAIXO + PONTA_FIM), (x0, PONTA_Y_ALTO)]
        booleano(barra, prisma("ponta", espelhar(pts, lado), -hz, hz), "UNION")

        # Furo e abertura do C (para baixo)
        booleano(barra, prisma("furo", circulo(cx, ANEL_Y, ANEL_R_INT), -10, 10), "DIFFERENCE")
        # V: reta passando pela largura de dentro (no furo) e de fora (no anel)
        y_in, y_out = ANEL_Y - ANEL_R_INT, ANEL_Y - ANEL_R_EXT
        k = (FENDA_FORA - FENDA_DENTRO) / 2 / (y_in - y_out)  # abre k mm por mm descido
        def meia(y):
            return FENDA_DENTRO / 2 + k * (y_in - y)
        ya, yb = ANEL_Y, ANEL_Y - 12  # do centro do furo até bem abaixo do anel
        fenda = prisma("fenda", [(cx - meia(yb), yb), (cx + meia(yb), yb),
                                 (cx + meia(ya), ya), (cx - meia(ya), ya)], -10, 10)
        booleano(barra, fenda, "DIFFERENCE")

    # Limpeza
    bpy.context.view_layer.objects.active = barra
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.001)
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    chanfrar(barra)

    dims = barra.dimensions
    print(f"DIMENSOES (mm): X={dims.x:.2f} Y={dims.y:.2f} Z={dims.z:.2f}")

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, "clip_filamento.blend"))
    barra.select_set(True)
    bpy.ops.wm.stl_export(filepath=os.path.join(OUT_DIR, "clip_filamento.stl"),
                          export_selected_objects=True, global_scale=1.0)

    # Prévias: em perspectiva e vista de cima
    s = bpy.context.scene
    s.render.engine = "BLENDER_WORKBENCH"
    cam_data = bpy.data.cameras.new("cam")
    cam = bpy.data.objects.new("cam", cam_data)
    s.collection.objects.link(cam)
    s.camera = cam
    cam_data.clip_end = 1000

    cam.location = (20, -110, 85)
    cam.rotation_euler = (-cam.location).to_track_quat("-Z", "Y").to_euler()
    s.render.resolution_x, s.render.resolution_y = 1200, 700
    s.render.filepath = os.path.join(OUT_DIR, "preview.png")
    bpy.ops.render.render(write_still=True)

    cam.location = (0, 2, 120)
    cam.rotation_euler = (0, 0, 0)
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 115
    s.render.resolution_x, s.render.resolution_y = 1600, 420
    s.render.filepath = os.path.join(OUT_DIR, "preview_topo.png")
    bpy.ops.render.render(write_still=True)


main()
