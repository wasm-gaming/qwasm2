/*
Copyright (C) 2026 wasm-gaming contributors

This program is free software; you can redistribute it and/or
modify it under the terms of the GNU General Public License
as published by the Free Software Foundation; either version 2
of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

See the GNU General Public License for more details.
*/
// web_gamepad.c -- the browser's gamepads, and the page's touch controls
//
// Read from the Gamepad API, not through SDL: a gamepad plugged in before the page
// started, or replaced by the page, is there all the same.
//
// The buttons are Quake II's own gamepad keys (BTN_SOUTH, SHOULDR_LEFT...), to be bound like
// any other; the sticks go through its dead zones and layouts (joy_*). Start opens and
// closes the menu, on release and only if Select was not held with it: both together
// belong to the page.

#include <emscripten.h>
#include <emscripten/html5.h>
#include "../../client/header/client.h"
#include "../../client/header/keyboard.h"
#include "header/web_input.h"

#define PAD_BUTTONS		17
#define PAD_TRIGGERS	6
#define PAD_SELECT		8
#define PAD_START		9
#define PAD_UP			12
#define PAD_LEFT		14
#define PAD_AXES		4

#define REPEAT_DELAY	400		// milliseconds
#define REPEAT_RATE		120

// The standard mapping's buttons as Quake II's keys
static const int keys[PAD_BUTTONS] = {
	K_BTN_SOUTH, K_BTN_EAST, K_BTN_WEST, K_BTN_NORTH,
	K_SHOULDER_LEFT, K_SHOULDER_RIGHT, K_TRIG_LEFT, K_TRIG_RIGHT,
	K_BTN_BACK, K_BTN_START, K_STICK_LEFT, K_STICK_RIGHT,
	K_DPAD_UP, K_DPAD_DOWN, K_DPAD_LEFT, K_DPAD_RIGHT, K_BTN_GUIDE
};

static qboolean	held[PAD_BUTTONS];
static int		repeat_at[PAD_BUTTONS];
static qboolean	start_with_select;

static float	touch_side, touch_forward;	// -1 to 1, until told otherwise

// Every pad plugged in plays: buttons add up and the stick pushed furthest wins.
static void ReadPads (qboolean *down, float *axes)
{
	EmscriptenGamepadEvent pad;
	float trigger = Cvar_VariableValue ("joy_trigger");
	int i, j, count;

	memset (axes, 0, PAD_AXES * sizeof(*axes));
	memset (down, 0, PAD_BUTTONS * sizeof(*down));

	if (emscripten_sample_gamepad_data () != EMSCRIPTEN_RESULT_SUCCESS)
		return;

	count = emscripten_get_num_gamepads ();
	for (i = 0 ; i < count ; i++)
	{
		if (emscripten_get_gamepad_status (i, &pad) != EMSCRIPTEN_RESULT_SUCCESS || !pad.connected)
			continue;
		for (j = 0 ; j < PAD_BUTTONS && j < pad.numButtons ; j++)
		{
			float enough = (j == PAD_TRIGGERS || j == PAD_TRIGGERS+1) && trigger > 0 ? trigger : 0.5f;
			if (pad.digitalButton[j] || pad.analogButton[j] > enough)
				down[j] = true;
		}
		for (j = 0 ; j < PAD_AXES && j < pad.numAxes ; j++)
			if (fabs (pad.axis[j]) > fabsf (axes[j]))
				axes[j] = pad.axis[j];
	}
}

// Once per frame, before the commands run
void IN_WebGamepad (float axes[PAD_AXES])
{
	qboolean down[PAD_BUTTONS];
	int now = Sys_Milliseconds ();
	int i;

	ReadPads (down, axes);

	if (cls.key_dest == key_menu)
	{	// the left stick moves through the menus as the directional pad does
		down[PAD_UP] |= axes[1] < -0.5;
		down[PAD_UP+1] |= axes[1] > 0.5;
		down[PAD_LEFT] |= axes[0] < -0.5;
		down[PAD_LEFT+1] |= axes[0] > 0.5;
	}

	for (i = 0 ; i < PAD_BUTTONS ; i++)
	{
		if (i == PAD_START)
		{
			if (down[i] && down[PAD_SELECT])
				start_with_select = true;
			if (!down[i] && held[i])
			{
				if (!start_with_select)
				{
					Key_Event (K_ESCAPE, true, true);
					Key_Event (K_ESCAPE, false, true);
				}
				start_with_select = false;
			}
		}
		else if (down[i] != held[i])
		{
			Key_Event (keys[i], down[i], true);
			repeat_at[i] = now + REPEAT_DELAY;
		}
		else if (down[i] && i >= PAD_UP && i <= PAD_LEFT+1 && cls.key_dest == key_menu
			&& now >= repeat_at[i])
		{
			Key_Event (keys[i], false, true);
			Key_Event (keys[i], true, true);
			repeat_at[i] = now + REPEAT_RATE;
		}
		held[i] = down[i];
	}
}

// The page's own controls, on a touch screen: there is no stick to read, it says where it is.
EMSCRIPTEN_KEEPALIVE void web_move (float side, float forward)
{
	touch_side = side;
	touch_forward = forward;
}

// All the way is a run, the same as the gamepad's
void IN_WebMove (usercmd_t *cmd)
{
	if (cls.key_dest != key_game)
		return;
	cmd->sidemove += cl_sidespeed->value * 2 * touch_side;
	cmd->forwardmove += cl_forwardspeed->value * 2 * touch_forward;
}

// Turns the view by these degrees, right and down, as moving the mouse does.
EMSCRIPTEN_KEEPALIVE void web_look (float right, float down)
{
	if (cls.state != ca_active || cls.key_dest != key_game || cl_paused->value)
		return;
	cl.viewangles[YAW] -= right;
	cl.viewangles[PITCH] += down;	// the engine keeps it within bounds
}
