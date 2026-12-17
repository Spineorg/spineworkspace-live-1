from pathlib import Path
import matplotlib.pyplot as plt
import numpy as np

OUT = Path('/mnt/agents/output/spine_gtm_work/assets')
OUT.mkdir(parents=True, exist_ok=True)
NAVY = '#232D42'
BLUE = '#4356A9'
PINK = '#EB4F72'
EMERALD = '#10B981'
MUTED = '#73809A'
GRID = '#E7EAF0'
BG = '#FFFFFF'
plt.rcParams.update({
    'font.family': 'DejaVu Sans',
    'font.size': 10,
    'axes.titlesize': 16,
    'axes.titleweight': 'bold',
    'axes.labelcolor': NAVY,
    'text.color': NAVY,
    'xtick.color': MUTED,
    'ytick.color': MUTED,
    'axes.edgecolor': GRID,
    'figure.facecolor': BG,
    'axes.facecolor': BG,
})

def clean(ax):
    ax.spines[['top', 'right', 'left']].set_visible(False)
    ax.spines['bottom'].set_color(GRID)
    ax.grid(axis='y', color=GRID, linewidth=0.8)
    ax.set_axisbelow(True)

# ARR scenarios
labels = ['2027 exit', '2028 exit', '2029 exit']
conservative = [0.107, 0.55, 1.50]
base = [0.424, 1.993, 5.822]
upside = [1.066, 4.168, 12.328]
x = np.arange(3)
w = 0.24
fig, ax = plt.subplots(figsize=(12, 6.2))
for offset, vals, name, color in [(-w, conservative, 'Conservative', MUTED), (0, base, 'Base', BLUE), (w, upside, 'Upside', EMERALD)]:
    bars = ax.bar(x + offset, vals, width=w, label=name, color=color)
    for bar, val in zip(bars, vals):
        ax.text(bar.get_x() + bar.get_width()/2, val + max(upside)*0.015, f'${val:g}M', ha='center', va='bottom', fontsize=9, color=NAVY)
ax.set_title('Bottom-up ARR scenarios separate ambition from commitment', loc='left', pad=20)
ax.set_ylabel('Exit ARR (USD millions)')
ax.set_xticks(x, labels)
ax.set_ylim(0, 13)
ax.legend(frameon=False, ncol=3, loc='upper left')
clean(ax)
fig.text(0.125, 0.01, 'Planning scenarios, not forecasts. ARR uses ending User Pro, Team and Organization customer mix.', fontsize=9, color=MUTED)
fig.tight_layout(rect=[0, 0.04, 1, 1])
fig.savefig(OUT / 'arr-scenarios.png', dpi=180, bbox_inches='tight')
plt.close(fig)

# Quarterly ARR ramp by implemented commercial architecture
quarters = ['Q1 2027', 'Q2 2027', 'Q3 2027', 'Q4 2027']
pro_arr = np.array([3.648, 9.120, 14.592, 21.888])
team_arr = np.array([21.0, 84.0, 168.0, 252.0])
org_arr = np.array([0.0, 25.0, 75.0, 150.0])
fig, ax = plt.subplots(figsize=(12, 6.0))
ax.bar(quarters, pro_arr, color=MUTED, width=0.56, label='User Pro')
ax.bar(quarters, team_arr, bottom=pro_arr, color=BLUE, width=0.56, label='Team')
ax.bar(quarters, org_arr, bottom=pro_arr+team_arr, color=EMERALD, width=0.56, label='Organization')
for i, total in enumerate(pro_arr + team_arr + org_arr):
    ax.text(i, total + 10, f'${total:.0f}k', ha='center', color=NAVY, fontweight='bold')
ax.set_title('Base plan reaches $424k exit ARR through a mixed customer base', loc='left', pad=20)
ax.set_ylabel('Exit ARR (USD thousands)')
ax.set_ylim(0, 485)
ax.legend(frameon=False, ncol=3, loc='upper left')
clean(ax)
fig.text(0.125, 0.01, 'Q4 mix: 120 User Pro, 60 Team and 6 Organization customers. All volumes and realized ARR are targets.', fontsize=9, color=MUTED)
fig.tight_layout(rect=[0, 0.04, 1, 1])
fig.savefig(OUT / 'quarterly-ramp.png', dpi=180, bbox_inches='tight')
plt.close(fig)

# Funnel
stages = ['First meetings', 'Qualified opportunities', 'Supported evaluations', 'Organization agreements']
vals = [96, 48, 24, 6]
colors = [NAVY, BLUE, PINK, EMERALD]
fig, ax = plt.subplots(figsize=(12, 5.8))
y = np.arange(len(stages))
ax.barh(y, vals, color=colors, height=0.55)
ax.set_yticks(y, stages)
ax.invert_yaxis()
ax.set_xlim(0, 105)
for i, val in enumerate(vals):
    ax.text(val + 2, i, str(val), va='center', fontweight='bold', color=NAVY)
ax.set_title('2027 organization funnel: 96 first meetings produce six agreements', loc='left', pad=20)
ax.set_xlabel('Annual volume')
ax.grid(axis='x', color=GRID, linewidth=0.8)
ax.set_axisbelow(True)
ax.spines[['top', 'right', 'left']].set_visible(False)
ax.spines['bottom'].set_color(GRID)
fig.text(0.125, 0.01, 'Targets to validate: 50% meeting-to-qualified, 50% qualified-to-evaluation, 25% evaluation-to-Organization.', fontsize=9, color=MUTED)
fig.tight_layout(rect=[0, 0.04, 1, 1])
fig.savefig(OUT / 'annual-funnel.png', dpi=180, bbox_inches='tight')
plt.close(fig)

# Budget
cats = ['Core content and website', 'Customer proof and research', 'Community and events', 'Partner development', 'Paid validation', 'Sales enablement and demo', 'Outbound data and tools', 'Contingency']
perc = [20, 15, 15, 10, 10, 10, 10, 10]
fig, ax = plt.subplots(figsize=(12, 6.5))
y = np.arange(len(cats))
ax.barh(y, perc, color=[BLUE, EMERALD, NAVY, BLUE, PINK, BLUE, MUTED, '#B9C0CE'], height=0.55)
ax.set_yticks(y, cats)
ax.invert_yaxis()
ax.set_xlim(0, 24)
for i, val in enumerate(perc):
    ax.text(val + 0.5, i, f'{val}%  |  ${val*0.9:g}k', va='center', color=NAVY, fontweight='bold')
ax.set_title('Base six-month non-payroll GTM budget: $90k', loc='left', pad=20)
ax.set_xlabel('Share of budget and USD allocation')
ax.grid(axis='x', color=GRID, linewidth=0.8)
ax.set_axisbelow(True)
ax.spines[['top', 'right', 'left']].set_visible(False)
ax.spines['bottom'].set_color(GRID)
fig.text(0.125, 0.01, 'Release in tranches. Excludes product engineering, founder salary, and customer-specific delivery labor.', fontsize=9, color=MUTED)
fig.tight_layout(rect=[0, 0.04, 1, 1])
fig.savefig(OUT / 'budget-allocation.png', dpi=180, bbox_inches='tight')
plt.close(fig)

print('Created four planning charts.')
