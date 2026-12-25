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
// web_bridge.c -- what the page can ask of the engine, and what it is told
//
// Compiled into Quake II by scripts/build.sh. The page calls the web_* functions; the
// engine calls these optional hooks on Module:
//
//   onPersist()        files under /qwasm2 changed (a saved game, the autosave)
//   onQuit()           the player left through Quake II's own menu
//   onFatal(message)   Sys_Error: the engine has stopped

#include <setjmp.h>
#include <emscripten.h>
#include <emscripten/html5.h>
#include <SDL2/SDL.h>
#include "../../client/header/client.h"
#include "../../client/header/console.h"
#include "../../client/header/keyboard.h"

void CL_WriteConfiguration (void);	// cl_main.c
void Qcommon_ResetTime (void);		// frame.c
extern jmp_buf abortframe;		// clientserver.c

#define SERVER_IN_GAME	2	// ss_game: server.h and client.h cannot be used together
#define MIN_WIDTH	320
#define MIN_HEIGHT	200
#define MAX_SIDE	4096

static int is_paused;
static int is_closed;

static int Running (void)
{
	return !is_closed && cls.state != ca_uninitialized;
}

// While paused nothing draws: what changes the picture has to ask for it.
static void Redraw (void)
{
	if (!is_paused)
		return;
	VID_CheckChanges ();
	if (!cl.refresh_prepped && cls.state == ca_active)
		CL_PrepRefresh ();
	SCR_UpdateScreen ();
}

void wasm_sync_fs (void)
{
	EM_ASM (
		if (typeof Module['onPersist'] === 'function')
			Module['onPersist'] ();
	);
}

void wasm_notify_quit (void)
{
	is_closed = true;
	EM_ASM (
		if (typeof Module['onQuit'] === 'function')
			Module['onQuit'] ();
	);
}

void wasm_notify_fatal (const char *message)
{
	is_closed = true;
	EM_ASM ({
		if (typeof Module['onFatal'] === 'function')
			Module['onFatal'] (UTF8ToString ($0));
	}, message);
}

/*
Runs console text. Deferred, it runs at the start of the next frame, as if typed. Immediate,
it runs before returning, which also works while paused: only for commands that do not
change the level, such as "save".
*/
EMSCRIPTEN_KEEPALIVE int web_command (char *text, int immediate)
{
	if (!Running () || strlen (text) > 1000)
		return 0;

	if (immediate)
	{
		if (setjmp (abortframe))	// ERR_DROP: outside of a frame there is none to leave
			return 0;
		Cmd_ExecuteString (text);
	}
	else
	{
		Cbuf_AddText (text);
		Cbuf_AddText ("\n");
	}
	return 1;
}

EMSCRIPTEN_KEEPALIVE int web_set_cvar (char *name, char *value)
{
	if (!Running () || !Cvar_Get (name, NULL, 0))
		return 0;
	Cvar_Set (name, value);
	Redraw ();
	return 1;
}

// The value as text, or null when there is no such variable.
EMSCRIPTEN_KEEPALIVE char *web_get_cvar (char *name)
{
	cvar_t *var = Running () ? Cvar_Get (name, NULL, 0) : NULL;
	return var ? var->string : NULL;
}

// Writes config.cfg now (upstream only does it on exit, and a page never exits).
EMSCRIPTEN_KEEPALIVE void web_write_config (void)
{
	if (Running ())
		CL_WriteConfiguration ();
}

// Lets go of the keys held: their release would never reach a stopped engine.
static void ReleaseKeys (void)
{
	extern qboolean keydown[K_LAST];	// cl_keyboard.c
	int key;

	for (key = 0 ; key < K_LAST ; key++)
		if (keydown[key])
			Key_Event (key, false, true);
}

// Stops the frames and the sound.
EMSCRIPTEN_KEEPALIVE void web_pause (int paused)
{
	if (!Running () || paused == is_paused)
		return;
	is_paused = paused;

	if (paused)
	{
		ReleaseKeys ();
		SDL_SetRelativeMouseMode (SDL_FALSE);	// or SDL captures the mouse on the next click
		SDL_PauseAudio (1);
		emscripten_pause_main_loop ();
	}
	else
	{	// the mouse is captured again by the next frame, if the game wants it
		SDL_FlushEvents (SDL_KEYDOWN, SDL_MOUSEWHEEL);
		SDL_PauseAudio (0);
		Qcommon_ResetTime ();
		emscripten_resume_main_loop ();
	}
}

// Whether to ask the browser for the mouse, which by touch would only get in the way.
EMSCRIPTEN_KEEPALIVE void web_use_mouse (int yes)
{
	if (Running ())
		Cvar_Set ("in_grab", yes ? "2" : "0");
}

#define STATUS_IN_GAME	1	// a level is running and the player is in it
#define STATUS_IN_MENU	2	// Quake II's own menu is open
#define STATUS_CONSOLE	4	// the console is open
#define STATUS_DEMO	8	// a recorded demo is playing
#define STATUS_ENDED	16	// between two units, or at the end: the player cannot move
#define STATUS_DEAD	32	// the player is dead: Quake II refuses to save
#define STATUS_CINEMATIC	64	// a film or a still picture is on the screen

EMSCRIPTEN_KEEPALIVE int web_status (void)
{
	int status = 0;

	if (!Running ())
		return 0;
	if (cl.cinematictime > 0)
		status |= STATUS_CINEMATIC;
	else if (cls.state == ca_active && cl.refresh_prepped)
	{
		if (cl.attractloop)
			status |= STATUS_DEMO;
		else if (Com_ServerState () == SERVER_IN_GAME)
			status |= STATUS_IN_GAME;
	}
	if (cls.key_dest == key_menu)
		status |= STATUS_IN_MENU;
	if (cls.key_dest == key_console)
		status |= STATUS_CONSOLE;
	if (status & STATUS_IN_GAME)
	{
		if (cl.frame.playerstate.pmove.pm_type == PM_FREEZE)
			status |= STATUS_ENDED;
		else if (cl.frame.playerstate.stats[STAT_HEALTH] <= 0)
			status |= STATUS_DEAD;
	}
	return status;
}

// Draws now, for a picture of the game: without the console's last lines ("Saving
// game..."), which stay on for the player. What a page reads from the canvas is only there
// until the browser shows it.
EMSCRIPTEN_KEEPALIVE void web_redraw (void)
{
	float shown[NUM_CON_TIMES];
	cvar_t *partial;
	float was_partial = 0;

	if (!Running ())
		return;
	partial = Cvar_Get ("sw_partialrefresh", NULL, 0);
	memcpy (shown, con.times, sizeof(shown));
	memset (con.times, 0, sizeof(shown));
	if (partial)
	{	// or the software renderer skips a picture equal to the last one
		was_partial = partial->value;
		partial->value = 0;
	}
	SCR_UpdateScreen ();
	if (partial)
		partial->value = was_partial;
	memcpy (con.times, shown, sizeof(shown));
}

static int Clamp (int value, int min, int max)
{
	return value < min ? min : value > max ? max : value;
}

// The size of the picture, kept within what the renderers take: read it back from the
// canvas, one frame later.
EMSCRIPTEN_KEEPALIVE void web_set_size (int width, int height)
{
	if (!Running ())
		return;
	Cvar_SetValue ("r_mode", -1);
	Cvar_SetValue ("r_customwidth", Clamp (width, MIN_WIDTH, MAX_SIDE));
	Cvar_SetValue ("r_customheight", Clamp (height, MIN_HEIGHT, MAX_SIDE));
	Cmd_ExecuteString ("vid_restart");
	Redraw ();
}

// The end: no frames, no sound, and the page's keyboard and mouse let go of.
EMSCRIPTEN_KEEPALIVE void web_close (void)
{
	if (!Running ())
		return;
	web_pause (1);
	EM_ASM (	// SDL only disconnects it: a callback on its way would find its memory freed
		var audio = Module['SDL2'] && Module['SDL2'].audio;
		if (audio && audio.scriptProcessorNode)
			audio.scriptProcessorNode.onaudioprocess = null;
	);
	S_Shutdown ();
	emscripten_cancel_main_loop ();
	emscripten_html5_remove_all_event_listeners ();
	is_closed = true;
}

// Out of Quake II's menu and console, to the game: before starting or loading one from the page.
EMSCRIPTEN_KEEPALIVE void web_play (void)
{
	if (Running ())
		M_ForceMenuOff ();
}
