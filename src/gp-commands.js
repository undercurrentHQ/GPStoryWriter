// The signals and inline commands GP's own catalogs declare (CoreDialogueCommands, ScreenSignalCommands, LevelManagerCommands), for a game
// made in the tool: a Unity export brings its own list. Copied from an export; update it when GP's catalogs change.
export const GP_SIGNALS = [
  {
    "name": "BlackFlash",
    "description": "Flash the screen black.",
    "args": [],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "BlackIn",
    "description": "Fade in from black.",
    "args": [
      {
        "name": "fadeSeconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "BlackOut",
    "description": "Fade to black and back.",
    "args": [
      {
        "name": "seconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "BlackOutStay",
    "description": "Fade to black and stay.",
    "args": [
      {
        "name": "fadeSeconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "CamShake",
    "description": "Built-in dialogue signal.",
    "args": [],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "Cancel",
    "description": "Built-in dialogue signal.",
    "args": [],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "ClearPortraits",
    "description": "Remove all portraits.",
    "args": [],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "EndMission",
    "description": "Hide the mission panel.",
    "args": [],
    "source": "LevelManagerCommands"
  },
  {
    "name": "FadeOutCenter",
    "description": "Built-in dialogue signal.",
    "args": [],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "FadeOutLeft",
    "description": "Built-in dialogue signal.",
    "args": [],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "FadeOutRight",
    "description": "Built-in dialogue signal.",
    "args": [],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "FreeMove",
    "description": "Enable free move when this conversation ends (e.g. after a mini game's follow-up conversation).",
    "args": [],
    "source": "LevelManagerCommands"
  },
  {
    "name": "Go",
    "description": "Change location.",
    "args": [
      {
        "name": "location",
        "kind": "Location",
        "allowList": false,
        "values": []
      }
    ],
    "source": "LevelManagerCommands"
  },
  {
    "name": "GoBlack",
    "description": "Change location and stay black.",
    "args": [
      {
        "name": "location",
        "kind": "Location",
        "allowList": false,
        "values": []
      }
    ],
    "source": "LevelManagerCommands"
  },
  {
    "name": "GoBlackFor",
    "description": "Change location and stay black for some seconds, then fade in.",
    "args": [
      {
        "name": "location",
        "kind": "Location",
        "allowList": false,
        "values": []
      },
      {
        "name": "seconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "LevelManagerCommands"
  },
  {
    "name": "GoStoryScene",
    "description": "Go to this story scene next (e.g. the branch the player chose).",
    "args": [
      {
        "name": "storyScene",
        "kind": "StoryScene",
        "allowList": false,
        "values": []
      }
    ],
    "source": "LevelManagerCommands"
  },
  {
    "name": "HideF",
    "description": "Hide the fullscreen image.",
    "args": [
      {
        "name": "fadeSeconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      },
      {
        "name": "delay",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "HideIcon",
    "description": "Built-in dialogue signal.",
    "args": [],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "HideImage",
    "description": "Built-in dialogue signal.",
    "args": [],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "HidePhoneChat",
    "description": "Built-in dialogue signal.",
    "args": [],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "Mission",
    "description": "Show the mission panel and enable free move.",
    "args": [
      {
        "name": "missionIndex",
        "kind": "WholeNumber",
        "allowList": false,
        "values": []
      }
    ],
    "source": "LevelManagerCommands"
  },
  {
    "name": "Next",
    "description": "Start another conversation after a delay.",
    "args": [
      {
        "name": "conversation",
        "kind": "Conversation",
        "allowList": false,
        "values": []
      },
      {
        "name": "delay",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "NextStoryScene",
    "description": "Go to the next story scene.",
    "args": [],
    "source": "LevelManagerCommands"
  },
  {
    "name": "ShowF",
    "description": "Show fullscreen image(s) (several joined by &).",
    "args": [
      {
        "name": "sprites",
        "kind": "Sprite",
        "allowList": true,
        "values": []
      },
      {
        "name": "seconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "StopSound",
    "description": "Fade out a sound that is playing, e.g. a loop started by a line.",
    "args": [
      {
        "name": "clip",
        "kind": "Sound",
        "allowList": false,
        "values": []
      },
      {
        "name": "fadeSeconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "Wait",
    "description": "Hide the text box and wait before showing this entry.",
    "args": [
      {
        "name": "seconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "WhiteFlash",
    "description": "Flash the screen white.",
    "args": [],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "WhiteIn",
    "description": "Fade in from white.",
    "args": [
      {
        "name": "fadeSeconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "WhiteOut",
    "description": "Fade to white and back.",
    "args": [
      {
        "name": "seconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "ScreenSignalCommands"
  },
  {
    "name": "WhiteOutStay",
    "description": "Fade to white and stay.",
    "args": [
      {
        "name": "fadeSeconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "ScreenSignalCommands"
  }
];

export const GP_INLINE_COMMANDS = [
  {
    "name": "play",
    "description": "Play a sound.",
    "args": [
      {
        "name": "clip",
        "kind": "Sound",
        "allowList": false,
        "values": []
      }
    ],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "show",
    "description": "Show a cut-in image.",
    "args": [
      {
        "name": "sprite",
        "kind": "Sprite",
        "allowList": false,
        "values": []
      }
    ],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "showf",
    "description": "Show a fullscreen image.",
    "args": [
      {
        "name": "sprite",
        "kind": "Sprite",
        "allowList": false,
        "values": []
      }
    ],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "showi",
    "description": "Show a cut-in icon.",
    "args": [
      {
        "name": "sprite",
        "kind": "Sprite",
        "allowList": false,
        "values": []
      }
    ],
    "source": "CoreDialogueCommands"
  },
  {
    "name": "wait",
    "description": "Pause the typewriter.",
    "args": [
      {
        "name": "seconds",
        "kind": "Number",
        "allowList": false,
        "values": []
      }
    ],
    "source": "CoreDialogueCommands"
  }
];

// A topdown game (GP Topdown): the dialogue's and the screen's signals, going to another
// stage, and stage directions (emotes, walks, the camera).
export const GP_TOPDOWN_SIGNALS = [
  ...GP_SIGNALS.filter((s) => s.source !== "LevelManagerCommands"),
  {
    "name": "GoStage",
    "description": "Go to another stage.",
    "args": [
      { "name": "stage", "kind": "Stage", "allowList": false, "values": [] },
      { "name": "startPoint", "kind": "StartPoint", "allowList": false, "values": [] }
    ],
    "source": "TopdownCommands"
  },
  {
    "name": "Emote",
    "description": "An emote pops up above someone's head (a marker Id, or Player).",
    "args": [
      { "name": "who", "kind": "Marker", "allowList": false, "values": [] },
      { "name": "emote", "kind": "Emote", "allowList": false, "values": [] }
    ],
    "source": "TopdownCommands"
  },
  {
    "name": "Walk",
    "description": "Someone (a marker Id, or Player) walks to a marker, around what is in the way.",
    "args": [
      { "name": "who", "kind": "Walker", "allowList": false, "values": [] },
      { "name": "spot", "kind": "Marker", "allowList": false, "values": [] }
    ],
    "source": "TopdownCommands"
  },
  {
    "name": "Act",
    "description": "Someone (a marker Id, or Player) does one of the game's own actions. Idle: they stand normally again.",
    "args": [
      { "name": "who", "kind": "Walker", "allowList": false, "values": [] },
      { "name": "action", "kind": "Action", "allowList": false, "values": [] }
    ],
    "source": "TopdownCommands"
  },
  {
    "name": "CamTo",
    "description": "The camera moves to a marker and stays there.",
    "args": [
      { "name": "spot", "kind": "Marker", "allowList": false, "values": [] },
      { "name": "seconds", "kind": "Number", "allowList": false, "values": [] }
    ],
    "source": "TopdownCommands"
  },
  {
    "name": "CamBack",
    "description": "The camera moves back to the player.",
    "args": [
      { "name": "seconds", "kind": "Number", "allowList": false, "values": [] }
    ],
    "source": "TopdownCommands"
  },
  {
    "name": "Follow",
    "description": "Someone follows the player from now on, to other stages too.",
    "args": [
      { "name": "who", "kind": "Walker", "allowList": false, "values": [] }
    ],
    "source": "TopdownCommands"
  },
  {
    "name": "StopFollow",
    "description": "Someone stops following the player.",
    "args": [
      { "name": "who", "kind": "Walker", "allowList": false, "values": [] }
    ],
    "source": "TopdownCommands"
  },
  {
    "name": "WaitDone",
    "description": "The story waits until the walks, actions, emotes and camera moves so far are done.",
    "args": [],
    "source": "TopdownCommands"
  }
].sort((a, b) => (a.name < b.name ? -1 : 1));

// The catalogs GP itself declares (any other source is the game's own code).
export const GP_SOURCES = ["CoreDialogueCommands", "ScreenSignalCommands", "LevelManagerCommands", "TopdownCommands"];
