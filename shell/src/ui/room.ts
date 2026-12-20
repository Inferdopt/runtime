import { createContext, useContext } from "react";

// Whether this is drawn in a window over the page (ui/Dialog.tsx, sdk/SideSheet.tsx), where an app's fields belong:
// a form there leaves its title to the window.
export const InputRoom = createContext(false);
export const useInputRoom = (): boolean => useContext(InputRoom);
