// The signals and inline commands GP's own catalogs declare (CoreDialogueCommands, LevelManagerCommands), for a game
// made in the tool: a Unity export brings its own list. Copied from an export; update it when GP's catalogs change.
export const GP_SIGNALS = [
  {
    "name": "BlackFlash",
    "description": "Flash the screen black.",
    "args": [],
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
    "source": "LevelManagerCommands"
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
