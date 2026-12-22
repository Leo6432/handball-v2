"""Steps in a low stance (defenders, goalkeeper) that no capture shows well.

The feet are computed: each one stays on its place of the floor while it carries the body, then goes to the next place with a smooth arc.
The trunk and the arms are those of a stance, moved by what a captured cycle of the same kind does around its mean pose."""
import numpy as np

import feet
import layers as L
import rig
from rig import IDX, NB, REST, qinv, qmul, qnorm

from retarget import Motion

# part of the captured oscillation kept by each joint
LIFE = {"pelvis": 0.55, "spine_01": 0.7, "spine_02": 0.7, "spine_03": 0.7, "neck_01": 0.5, "head": 0.5}
ARM_LIFE = {"clavicle": 0.7, "upperarm": 0.4, "lowerarm": 0.4, "hand": 0.4}


def mean_pose(m, symmetric=True):
    """mean pose of a stance (pelvis above the origin); symmetric: averaged with its mirror image"""
    ms = [m, m.mirrored()] if symmetric else [m]
    q = np.concatenate([x.q for x in ms])
    q = q * np.where((q * q[:1]).sum(-1, keepdims=True) < 0, -1, 1)
    return np.array([0, m.pelvis[:, 1].mean(), 0]), qnorm(q.mean(0))


def around(base, cycle, gain):
    """rotations of `base` [bones, 4] moved like the cycle [n, bones, 4] moves around its own mean"""
    out = np.empty_like(cycle)
    for b in range(NB):
        q = cycle[:, b] * np.where((cycle[:, b] * cycle[:1, b]).sum(-1, keepdims=True) < 0, -1, 1)
        d = qmul(qinv(qnorm(q.mean(0))), q)
        out[:, b] = qmul(base[b], L.from_rotvec(L.rotvec(d) * gain.get(b, 0.0)))
    return out


def stepping(stance, cycle, T, v, direction=0.0, duty=0.56, land=(0.0, 0.5), width=0.42, ahead=(0.0, 0.0), lift=0.06, heel=30.0, yaw=12.0, height=None,
             life=1.0, arms=1.0, bob=0.5, sway=0.8, symmetric=True):
    """closed cycle [n images], travel, T, contacts: what gait.finish wants.

    direction 0 forward, 90 left, 180 back; duty: share of the cycle on the floor; land: instants where the left and the right foot land;
    width: between the supports; ahead: (left, right) supports in front of the body; heel: degrees of the heel when the foot leaves"""
    n = len(cycle)
    u = np.arange(n) / n
    p0, q0 = mean_pose(stance, symmetric)
    gain = {IDX[b]: k * life for b, k in LIFE.items()}
    gain.update({IDX[f"{b}_{s}"]: k * arms for b, k in ARM_LIFE.items() for s in "lr"})
    p = np.repeat(p0[None], n, 0) + (cycle.pelvis - cycle.pelvis.mean(0)) * [sway, bob, 0.5]
    if height is not None:
        p[:, 1] += height - p0[1]
    m = Motion(p, around(q0, cycle.q, gain), n / T, "steps")
    a = np.radians(direction)
    way = np.array([np.sin(a), 0, np.cos(a)])
    ankles, soles, bend, con = {}, {}, {}, {}
    for k, s in enumerate("lr"):
        g = L.SG[s]
        base = np.array([g * width / 2, 0, ahead[k]])  # place of the ball of the foot in the middle of its support, seen by the body
        x = np.mod(u - land[k], 1.0)
        fly = np.clip((x - duty) / (1 - duty), 0, 1)
        # on the floor it goes away with the floor, in the air it catches up `v * T`
        jerk = fly ** 3 * (10 - 15 * fly + 6 * fly * fly)
        along = v * T * (duty / 2 - x + jerk)
        ball = base + along[:, None] * way
        ball[:, 1] = lift * np.sin(np.pi * fly ** 0.85) ** 1.5
        # the heel leaves the floor before the end of the support, the foot is flat again when it lands
        peak = duty + 0.12 * (1 - duty)
        phi = heel * L.smoothstep(duty - 0.26, peak, x) * (1 - L.smoothstep(peak, 0.97, x))
        rel, toes = feet._rolling(s, phi)
        psi = feet.yaw_quat(np.full(n, g * yaw))
        ankles[s] = ball + rig.qrot(psi, rel)
        soles[s] = qmul(psi, rig.axis_angle([1.0, 0, 0], np.radians(phi)))
        bend[s] = toes * (fly <= 0) + toes * (fly > 0) * (1 - L.smoothstep(0, 0.4, fly))
        con[s] = [[land[k], land[k] + duty]]
    m = feet.legs(m, ankles, soles, bend)
    return m, way[[0, 2]] * v * T, T, con
