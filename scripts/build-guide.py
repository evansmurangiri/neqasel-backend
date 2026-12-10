"""Builds assets/NeQasel-Setup-Guide.pdf (static: contains no licence keys or private URLs).
Run: python3 scripts/build-guide.py   (needs reportlab)"""
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_CENTER
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer, Table,
                                TableStyle, PageBreak, KeepTogether)

GREEN = colors.HexColor('#059669'); DARK = colors.HexColor('#0b1f1c'); GREY = colors.HexColor('#4b5563')
LIGHT = colors.HexColor('#ecfdf5'); AMBER = colors.HexColor('#fffbeb'); AMBERB = colors.HexColor('#f59e0b')
RED = colors.HexColor('#b91c1c')

H1 = ParagraphStyle('H1', fontName='Helvetica-Bold', fontSize=22, leading=26, textColor=DARK, spaceAfter=4)
H2 = ParagraphStyle('H2', fontName='Helvetica-Bold', fontSize=14, leading=18, textColor=GREEN, spaceBefore=14, spaceAfter=6, keepWithNext=1)
B = ParagraphStyle('B', fontName='Helvetica', fontSize=10.5, leading=15, textColor=colors.HexColor('#1f2937'))
SM = ParagraphStyle('SM', parent=B, fontSize=9, leading=12.5, textColor=GREY)
STEPT = ParagraphStyle('ST', parent=B, fontName='Helvetica-Bold', fontSize=11.5, leading=15, textColor=DARK)
CELL = ParagraphStyle('CELL', parent=B, fontSize=9.5, leading=13)
CELLB = ParagraphStyle('CELLB', parent=CELL, fontName='Helvetica-Bold')
KEY = ParagraphStyle('KEY', parent=B, fontName='Courier-Bold', fontSize=10)

def P(t, s=B): return Paragraph(t, s)

def step(n, title, lines):
    body = [P(title, STEPT)] + [P(l, B) for l in lines]
    num = Table([[P('<font color="white"><b>%s</b></font>' % n,
                    ParagraphStyle('n', parent=B, alignment=TA_CENTER, fontSize=14, leading=16))]],
                colWidths=[9*mm], rowHeights=[9*mm])
    num.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), GREEN), ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
                             ('ROUNDEDCORNERS', [4, 4, 4, 4])]))
    t = Table([[num, body]], colWidths=[14*mm, 156*mm])
    t.setStyle(TableStyle([('VALIGN', (0, 0), (-1, -1), 'TOP'), ('BOTTOMPADDING', (0, 0), (-1, -1), 10),
                           ('LINEBELOW', (0, 0), (-1, -1), 0.4, colors.HexColor('#d1d5db'))]))
    return KeepTogether([t, Spacer(1, 6)])

def note(text, kind='tip'):
    bg, bd, lab = (LIGHT, GREEN, 'TIP') if kind == 'tip' else (AMBER, AMBERB, 'IMPORTANT')
    t = Table([[P('<b>%s:</b> %s' % (lab, text), CELL)]], colWidths=[170*mm])
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), bg), ('BOX', (0, 0), (-1, -1), 0.8, bd),
                           ('LEFTPADDING', (0, 0), (-1, -1), 9), ('RIGHTPADDING', (0, 0), (-1, -1), 9),
                           ('TOPPADDING', (0, 0), (-1, -1), 6), ('BOTTOMPADDING', (0, 0), (-1, -1), 7)]))
    return KeepTogether([t, Spacer(1, 8)])

def table(rows, widths, head=True):
    data = [[P(c, CELLB if (head and i == 0) else CELL) for c in r] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if head else 0)
    st = [('GRID', (0, 0), (-1, -1), 0.4, colors.HexColor('#d1d5db')), ('VALIGN', (0, 0), (-1, -1), 'TOP'),
          ('TOPPADDING', (0, 0), (-1, -1), 5), ('BOTTOMPADDING', (0, 0), (-1, -1), 5)]
    if head: st.append(('BACKGROUND', (0, 0), (-1, 0), LIGHT))
    t.setStyle(TableStyle(st))
    return t

def page(c, d):
    c.saveState()
    c.setFillColor(GREEN); c.rect(0, A4[1] - 8*mm, A4[0], 8*mm, stroke=0, fill=1)
    c.setFont('Helvetica', 8); c.setFillColor(GREY)
    c.drawString(20*mm, 10*mm, 'NeQasel Setup Guide')
    c.drawRightString(A4[0] - 20*mm, 10*mm, 'Page %d' % d.page)
    c.restoreState()

doc = BaseDocTemplate('assets/NeQasel-Setup-Guide.pdf', pagesize=A4, leftMargin=20*mm, rightMargin=20*mm,
                      topMargin=18*mm, bottomMargin=18*mm, title='NeQasel Setup Guide', author='NeQasel',
                      subject='Installing and activating your NeQasel Expert Advisor on MetaTrader 5')
doc.addPageTemplates([PageTemplate(id='p', frames=[Frame(20*mm, 18*mm, 170*mm, A4[1] - 36*mm, id='f')], onPage=page)])
S = []

S += [Spacer(1, 6), P('NeQasel Setup Guide', H1),
      P('Install, activate and run your NeQasel Expert Advisor (EA) on MetaTrader 5', ParagraphStyle('sub', parent=B, fontSize=12, textColor=GREY)),
      Spacer(1, 10)]

S += [P('Before you start', H2),
      table([['You need', 'Where to get it'],
             ['The EA file (<b>.ex5</b>)', 'In this download (or My Orders on the NeQasel website).'],
             ['Your <b>licence key</b>', 'My Orders on the NeQasel website, with a Copy button.'],
             ['MetaTrader 5 (desktop)', 'From your broker. MT5 on a VPS works the same way.'],
             ['Your MT5 <b>login number</b> and <b>server name</b>', 'Shown in MT5 (see Step 3).']],
            [60*mm, 110*mm]),
      Spacer(1, 6),
      note('Each licence works on <b>up to 2 MT5 accounts</b>. Register each account once on the website (Step 3). '
           'The EA trades <b>gold only</b> (symbols such as XAUUSD).', 'tip')]

S += [P('Quick overview', H2),
      P('1. Put the file in MT5 &nbsp;&nbsp;|&nbsp;&nbsp; 2. Allow the licence check &nbsp;&nbsp;|&nbsp;&nbsp; 3. Register your account<br/>'
        '4. Attach the EA to a gold chart &nbsp;&nbsp;|&nbsp;&nbsp; 5. Paste your licence key &nbsp;&nbsp;|&nbsp;&nbsp; 6. Turn on Algo Trading', B),
      Spacer(1, 10), P('Step-by-step installation', H2)]

S += [step('1', 'Put the EA into MetaTrader 5',
           ['Open your download and find the file ending in <b>.ex5</b>. If it is inside a .zip, extract it first.',
            'In MT5 press <b>Ctrl + N</b> to open the <b>Navigator</b> panel.',
            'Right-click <b>Expert Advisors</b> and choose <b>Open Folder</b>. A folder window opens.',
            '<b>Copy the .ex5 file and paste it into that folder.</b>',
            'Back in MT5, right-click <b>Expert Advisors</b> in the Navigator and choose <b>Refresh</b>. The EA now appears in the list.']),
      note('If you do not see "Open Folder", use <b>File &gt; Open Data Folder &gt; MQL5 &gt; Experts</b> and paste the file there, '
           'then restart MT5.', 'tip')]

S += [step('2', 'Allow the licence check (one time)',
           ['In MT5 go to <b>Tools &gt; Options &gt; Expert Advisors</b>.',
            'Tick <b>Allow WebRequest for listed URL</b>.',
            'Click the empty line below, add the <b>licensing server address</b> shown in <b>My Orders</b> on the NeQasel website '
            '(it starts with https://), and press <b>OK</b>.']),
      note('Copy the address exactly as shown. Without this step the EA cannot verify your licence and will not open new trades.', 'important')]

S += [step('3', 'Register your MT5 account on the website',
           ['Find your <b>login</b> and <b>server</b> in MT5: look at the MT5 title bar at the top (it reads like '
            '"12345678 - BrokerName-Live: ...") or open <b>Navigator &gt; Accounts</b>.',
            'On the NeQasel website sign in, open <b>My Orders</b>, find your licence and click <b>+ Register MT5 account</b>.',
            'Enter the <b>login number</b> and the <b>server name exactly as MT5 shows it</b>, then click <b>Review</b>, check the details and click <b>Yes, lock this account</b>.']),
      note('<b>Accounts are permanent.</b> Each licence is locked to <b>2 MT5 accounts</b>. Once you register an account it stays on your '
           'licence and <b>cannot be changed or removed</b>, so double-check the login and server name before you confirm. '
           'A demo account and a live account on the same broker are <b>two separate accounts</b> and use two slots. '
           'The server name must match exactly (for example "BrokerName-Demo" is not the same as "BrokerName-Live").', 'important')]

S += [step('4', 'Open a gold chart and attach the EA',
           ['Open a chart of <b>XAUUSD</b> (or your broker\'s gold symbol, for example GOLD or XAUUSDm).',
            'In the Navigator (Ctrl + N), open <b>Expert Advisors</b>, then <b>drag the EA onto the chart</b> '
            '(or double-click it).']),
      step('5', 'Paste your licence key',
           ['In the window that opens, click the <b>Inputs</b> tab.',
            'Find the section <b>0. NeQasel License Verification</b>.',
            'Paste your key into <b>Customer license key</b>. Copy it from My Orders and paste it, do not retype it.']),
      step('6', 'Turn on Algo Trading',
           ['Open the <b>Common</b> tab and tick <b>Allow Algo Trading</b>, then click <b>OK</b>.',
            'Make sure the <b>Algo Trading</b> button in the MT5 toolbar is <b>green</b>.']),
      step('7', 'Check that it works',
           ['Look at the panel on the chart and the <b>Experts</b> tab at the bottom of MT5 (Ctrl + T opens the Toolbox).',
            'A working licence shows <b>VALID</b>. If it shows <b>BLOCKED</b>, read the reason next to it and see the table below.',
            'The EA re-checks your licence about every 5 minutes.'])]

S += [P('Using your second broker or account', H2),
      P('Your licence covers 2 MT5 accounts. You can start with one and add the second any time:', B), Spacer(1, 4),
      P('1. Register the second account on the website (Step 3).<br/>'
        '2. Install the EA in that MT5 (Steps 1 and 2) and attach it to a gold chart.<br/>'
        '3. Paste the <b>same</b> licence key (Step 5).', B), Spacer(1, 6),
      note('To save typing, click <b>Save</b> in the Inputs tab to store a preset file, and <b>Load</b> it on your other MT5.', 'tip'),
      P('Removing and re-attaching the EA', H2),
      P('Your licence is tied to your <b>MT5 account</b>, not to the chart. You can remove the EA from a chart, close MT5, '
        'restart it or move the EA to another chart on the same account and attach it again. It keeps working. '
        'You do not need to activate again. Simply paste the licence key again if the Inputs are empty.', B), Spacer(1, 6),
      P('Your licence is locked to 2 accounts', H2),
      P('A licence works only on the 2 MT5 accounts registered to it. This protects your purchase and cannot be changed from the website. '
        'If a broker closes one of your registered accounts, contact support through the website with your order reference and we will review it.', B)]

S += [P('Troubleshooting', H2),
      table([['What you see', 'What it means / what to do'],
             ['LICENSE KEY NOT ENTERED', 'The key field is empty. Paste it in Inputs > Customer license key.'],
             ['This MT5 account is not registered to the license', 'Register this exact login and server in My Orders (Step 3), then wait up to 5 minutes or re-attach the EA.'],
             ['SERVER UNREACHABLE (MT5 error 4014)', 'The licensing address is missing from Tools > Options > Expert Advisors > Allow WebRequest. Add it (Step 2) and re-attach the EA.'],
             ['SERVER UNREACHABLE (other)', 'No internet, or the server is down. A previously working licence keeps trading through short outages (about 5 minutes), then new trades pause until the connection returns.'],
             ['Both account slots are used', 'Your licence already has its 2 accounts. They are locked to the licence. Use the EA on those accounts, or contact support if one was closed.'],
             ['Invalid license key', 'The key was mistyped or has extra characters. Copy it again from My Orders.'],
             ['License was not issued for this product', 'You pasted a key from a different product. Use the NeQasel key.'],
             ['License is inactive or revoked', 'Your licence was deactivated. Please contact support.'],
             ['EA does nothing / no trades', 'Check the Algo Trading button is green, you are on a gold chart, and the panel shows VALID. The EA only trades when its own conditions are met.'],
             ['EA is not in the Navigator list', 'Re-do Step 1 and use Refresh, or restart MT5.']],
            [62*mm, 108*mm]),
      Spacer(1, 10),
      note('Open trades are never closed or abandoned because of a licence problem. If the licence becomes invalid, the EA stops '
           'opening <b>new</b> trades but keeps managing the trades that are already open.', 'tip'),
      P('Good practice', H2),
      P('- Test on a <b>demo account</b> first and confirm the panel shows VALID before using real money.<br/>'
        '- The licence check does <b>not</b> work in the MT5 Strategy Tester, so test it on a live demo chart.<br/>'
        '- Keep your licence key private. Do not share it or post it in screenshots.<br/>'
        '- Keep MT5 connected (a VPS is recommended for continuous running).<br/>'
        '- Download your files again any time from <b>My Orders</b> after signing in.', B),
      Spacer(1, 12),
      note('Trading leveraged products such as gold carries a high level of risk and you can lose money. '
           'Past performance does not guarantee future results. Only trade with money you can afford to lose.', 'important'),
      Spacer(1, 6), P('Need help? Contact NeQasel support through the website and include your order reference.', SM)]

doc.build(S)
print('built')
