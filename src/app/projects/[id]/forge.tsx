"use client";

import { createContext, useContext } from "react";

/** What the project's forge is called, for the text of the repository tab. */
export const ForgeName = createContext("GitHub");
export const useForgeName = () => useContext(ForgeName);
