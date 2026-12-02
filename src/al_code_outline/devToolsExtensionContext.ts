// Thanks to David Feldhoff for this chunk of code

import * as vscode from 'vscode';
import { ObjectTypes } from '../al/objectTypes';
import { ToolsSymbolInformationRequest } from './toolsSymbolInformationRequest';
import { ALDataTypes } from '../al/alDataTypes';

/**
 * Access to the API of the required extension AZ AL Dev Tools/AL Code Outline
 */
export class ALCodeOutlineExtension {
    private static instance: ALCodeOutlineExtension;
    private alCodeOutlineExtension: vscode.Extension<any>;

    private constructor(alCodeOutlineExtension: vscode.Extension<any>) {
        this.alCodeOutlineExtension = alCodeOutlineExtension;
    }

    public static async getInstance(): Promise<ALCodeOutlineExtension> {
        if (!this.instance) {
            const vsCodeExtension = vscode.extensions.getExtension('andrzejzwierzchowski.al-code-outline');
            if (!vsCodeExtension) {
                throw new Error('AL Code Outline has to be installed.');
            }
            this.instance = new ALCodeOutlineExtension(vsCodeExtension);
        }
        if (!this.instance.alCodeOutlineExtension.isActive) {
            await this.instance.alCodeOutlineExtension.activate();
        }
        return this.instance;
    }

    public getAPI() {
        return this.alCodeOutlineExtension.exports;
    }

    /**
     * Returns the names of all objects of a type that are known to the AL project of the active editor
     */
    public static async getObjectList(objectType: string): Promise<string[]> {
        const client = (await ALCodeOutlineExtension.getInstance()).getAPI().toolsLangServerClient;
        const request = new ToolsSymbolInformationRequest(undefined, false);
        let response: any;

        switch (objectType) {
            case ObjectTypes.table:
                response = await client.getTablesList(request);
                break;
            case ObjectTypes.codeunit:
                response = await client.getCodeunitsList(request);
                break;
            case ObjectTypes.page:
                response = await client.getPagesList(request);
                break;
            case ObjectTypes.report:
                response = await client.getReportsList(request);
                break;
            case ObjectTypes.query:
                response = await client.getQueriesList(request);
                break;
            case ObjectTypes.xmlport:
                response = await client.getXmlPortsList(request);
                break;
            case ObjectTypes.enum:
                response = await client.getEnumsList(request);
                break;
            case ObjectTypes.interface:
                response = await client.getInterfacesList(request);
                break;
        }

        const symbols: { name?: string }[] = (response && response.symbols) || [];
        return symbols.map(symbol => symbol.name).filter(name => !!name);
    }

    public static async getFirstSuggestedReportId(): Promise<number> {
        const api = (await ALCodeOutlineExtension.getInstance()).getAPI();
        return api.idReservationService.suggestObjectId(undefined, undefined, ALDataTypes.Report);
    }
}
